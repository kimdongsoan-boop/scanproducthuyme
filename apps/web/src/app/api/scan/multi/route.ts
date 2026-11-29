import { NextRequest, NextResponse } from "next/server";
import {
  AiProxyError,
  assertPayloadSize,
  callAiEngine,
  toErrorNextResponse,
} from "@/lib/ai/proxy";
import { groupDetectionsToPosItems } from "@/lib/ai/pos-grouper";
import { createScanLog } from "@/lib/ai/scan-logger";
import { getConfidenceLevel, getSimilarityThreshold } from "@/lib/ai/voting";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleDbError } from "@/lib/validation/catalog";
import type {
  AiAnalyzeTableResponse,
  MultiScanApiResponse,
  ProductVariantOption,
  ScanFamilyCandidate,
  TableDetectionMatched,
} from "@/types/ai";
import type {
  Json,
  MatchedProductFamilyRpc,
  MatchedVariantByDimensionsRpc,
} from "@/types/database";

const EMPTY_TABLE_MESSAGE =
  "Không phát hiện linh kiện nào trên bàn. Hãy đặt linh kiện tách rời nhau trên tấm lót.";

export async function POST(request: NextRequest) {
  try {
    const startMs = performance.now();
    const formData = await request.formData();
    const rawFile = formData.get("image") ?? formData.get("file");

    if (!(rawFile instanceof File) || rawFile.size === 0) {
      throw new AiProxyError(
        400,
        "VALIDATION_ERROR",
        "Vui lòng tải lên 1 ảnh mặt bàn hợp lệ.",
        { reason: "INVALID_IMAGE" }
      );
    }

    assertPayloadSize([rawFile]);

    const rawUseAruco = formData.get("use_aruco");
    const useAruco =
      typeof rawUseAruco === "string"
        ? rawUseAruco.trim().toLowerCase() !== "false"
        : true;

    const forwardForm = new FormData();
    forwardForm.append("image", rawFile, rawFile.name || "table.jpg");
    forwardForm.append("use_aruco", useAruco ? "true" : "false");

    const aiResult = await callAiEngine<AiAnalyzeTableResponse>(
      "/ai/v1/analyze-table",
      {
        method: "POST",
        body: forwardForm,
      }
    );

    const threshold = getSimilarityThreshold();

    if (aiResult.detections.length === 0) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startMs));
      const scanLogId = await createScanLog({
        scan_mode: "multi_table",
        latency_ms: latencyMs,
        detected_count: 0,
        raw_predictions: { results: [], threshold_used: threshold },
      });

      const emptyPayload: MultiScanApiResponse = {
        success: true,
        scan_mode: "multi_table",
        scan_log_id: scanLogId,
        latency_ms: latencyMs,
        aruco_detected: aiResult.aruco_detected,
        aruco_markers_found: aiResult.aruco_markers_found,
        pixel_per_mm: aiResult.pixel_per_mm,
        threshold_used: threshold,
        unmatched_count: 0,
        warped_image_base64: aiResult.warped_image_base64,
        detections: [],
        pos_items: [],
        message: EMPTY_TABLE_MESSAGE,
      };

      return NextResponse.json(emptyPayload, { status: 200 });
    }

    const supabaseAdmin = createAdminClient();

    // Parallel vector + dimension matching across all detected objects
    const rawMatchesPerDet = await Promise.all(
      aiResult.detections.map(async (det) => {
        const { data: familyMatches, error: famRpcError } =
          await supabaseAdmin.rpc("match_product_families", {
            query_embedding: det.embedding,
            match_threshold: 0.0,
            match_count: 5,
          });

        if (famRpcError) {
          handleDbError(famRpcError);
        }

        const topMatches = (familyMatches ?? []).slice(0, 3);
        const top1 = topMatches[0] ?? null;
        const meetsThreshold = top1 !== null && top1.max_similarity >= threshold;

        let dimMatches: MatchedVariantByDimensionsRpc[] = [];
        if (
          meetsThreshold &&
          top1 &&
          det.length_mm !== null &&
          det.width_mm !== null
        ) {
          const { data: variantMatches, error: varRpcError } =
            await supabaseAdmin.rpc("match_variant_by_dimensions", {
              p_family_id: top1.family_id,
              p_length_mm: det.length_mm,
              p_width_mm: det.width_mm,
            });
          if (varRpcError) {
            handleDbError(varRpcError);
          }
          dimMatches = variantMatches ?? [];
        }

        return {
          det,
          topMatches,
          meetsThreshold,
          dimMatches,
        };
      })
    );

    // Batch-fetch categories, active families, and active variants once (zero N+1 queries)
    const allTopFamilyIds = Array.from(
      new Set(
        rawMatchesPerDet.flatMap((entry) =>
          entry.topMatches.map((m) => m.family_id)
        )
      )
    );

    const categoryNames = new Map<string, string>();
    const activeFamiliesMap = new Map<
      string,
      {
        id: string;
        name: string;
        category_id: string;
        thumbnail_url: string | null;
        measure_type: MatchedProductFamilyRpc["measure_type"];
      }
    >();
    const variantsByFamily = new Map<string, ProductVariantOption[]>();

    if (allTopFamilyIds.length > 0) {
      const [
        { data: familiesData, error: famErr },
        { data: categoriesData, error: catErr },
        { data: variantsData, error: varErr },
      ] = await Promise.all([
        supabaseAdmin
          .from("product_families")
          .select("id, name, category_id, thumbnail_url, measure_type")
          .in("id", allTopFamilyIds)
          .eq("is_active", true),
        supabaseAdmin.from("categories").select("id, name"),
        supabaseAdmin
          .from("product_variants")
          .select(
            "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price"
          )
          .in("family_id", allTopFamilyIds)
          .eq("is_active", true)
          .order("price", { ascending: true }),
      ]);

      if (famErr) handleDbError(famErr);
      if (catErr) handleDbError(catErr);
      if (varErr) handleDbError(varErr);

      for (const cat of categoriesData ?? []) {
        categoryNames.set(cat.id, cat.name);
      }
      for (const fam of familiesData ?? []) {
        activeFamiliesMap.set(fam.id, fam);
      }
      for (const variant of variantsData ?? []) {
        const list = variantsByFamily.get(variant.family_id) ?? [];
        list.push({
          variant_id: variant.id,
          sku_code: variant.sku_code,
          variant_label: variant.variant_label,
          length_mm: variant.length_mm,
          width_mm: variant.width_mm,
          diameter_mm: variant.diameter_mm,
          unit: variant.unit,
          price: variant.price,
        });
        variantsByFamily.set(variant.family_id, list);
      }
    }

    const toCandidate = (
      match: MatchedProductFamilyRpc,
      rank: number
    ): ScanFamilyCandidate | null => {
      const fam = activeFamiliesMap.get(match.family_id);
      if (!fam) {
        return null;
      }
      return {
        rank,
        family_id: fam.id,
        family_name: fam.name,
        category_id: fam.category_id,
        category_name: categoryNames.get(fam.category_id) ?? "Chưa phân loại",
        thumbnail_url: fam.thumbnail_url,
        measure_type: fam.measure_type,
        similarity_score: Math.round(match.max_similarity * 10000) / 10000,
        matched_angles_count: match.matched_angles_count,
        confidence_level: getConfidenceLevel(match.max_similarity, threshold),
        variants: variantsByFamily.get(fam.id) ?? [],
      };
    };

    const matchedDetections: TableDetectionMatched[] = rawMatchesPerDet.map(
      ({ det, topMatches, meetsThreshold, dimMatches }) => {
        const hydratedTop: ScanFamilyCandidate[] = [];
        for (const m of topMatches) {
          const candidate = toCandidate(m, hydratedTop.length + 1);
          if (candidate) {
            hydratedTop.push(candidate);
          }
        }

        const top1 = hydratedTop[0] ?? null;
        const score = top1?.similarity_score ?? 0;
        const confidenceLevel = getConfidenceLevel(score, threshold);
        const isMatched = meetsThreshold && top1 !== null;

        let selectedVariant: ProductVariantOption | null = null;
        let dimensionErrorMm: number | null = null;

        if (isMatched && top1) {
          const bestDim = dimMatches[0];
          if (bestDim) {
            selectedVariant =
              top1.variants.find((v) => v.variant_id === bestDim.variant_id) ??
              {
                variant_id: bestDim.variant_id,
                sku_code: bestDim.sku_code,
                variant_label: bestDim.variant_label,
                length_mm: bestDim.length_mm,
                width_mm: bestDim.width_mm,
                diameter_mm: bestDim.diameter_mm,
                unit: bestDim.unit,
                price: bestDim.price,
              };
            dimensionErrorMm =
              Math.round(bestDim.dimension_error_mm * 100) / 100;
          } else {
            selectedVariant = top1.variants[0] ?? null;
          }
        }

        const alternatives = isMatched ? hydratedTop.slice(1, 3) : hydratedTop;

        return {
          det_id: det.det_id,
          bbox_norm: det.bbox_norm,
          rotated_box_norm: det.rotated_box_norm,
          length_mm: det.length_mm,
          width_mm: det.width_mm,
          matched: isMatched,
          below_threshold: !isMatched,
          confidence_level: confidenceLevel,
          dimension_error_mm: dimensionErrorMm,
          selected_family: isMatched ? top1 : null,
          selected_variant: isMatched ? selectedVariant : null,
          alternatives,
        };
      }
    );

    const { posItems, unmatchedCount } =
      groupDetectionsToPosItems(matchedDetections);
    const totalLatencyMs = Math.max(
      1,
      Math.round(performance.now() - startMs)
    );

    const rawPredictionsPayload: Json = {
      results: rawMatchesPerDet.map(({ det, topMatches }) => {
        const top1 = topMatches[0];
        return {
          det_id: det.det_id,
          family_id: top1?.family_id ?? "",
          family_name: top1?.family_name ?? "Không khớp",
          similarity_score: top1
            ? Math.round(top1.max_similarity * 10000) / 10000
            : 0,
          measured_length_mm: det.length_mm,
          measured_width_mm: det.width_mm,
          top3_family_ids: topMatches.map((m) => m.family_id),
        };
      }),
      threshold_used: threshold,
      unmatched_count: unmatchedCount,
    };

    const scanLogId = await createScanLog({
      scan_mode: "multi_table",
      latency_ms: totalLatencyMs,
      detected_count: aiResult.detections.length,
      raw_predictions: rawPredictionsPayload,
    });

    const responsePayload: MultiScanApiResponse = {
      success: true,
      scan_mode: "multi_table",
      scan_log_id: scanLogId,
      latency_ms: totalLatencyMs,
      aruco_detected: aiResult.aruco_detected,
      aruco_markers_found: aiResult.aruco_markers_found,
      pixel_per_mm: aiResult.pixel_per_mm,
      threshold_used: threshold,
      unmatched_count: unmatchedCount,
      warped_image_base64: aiResult.warped_image_base64,
      detections: matchedDetections,
      pos_items: posItems,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
