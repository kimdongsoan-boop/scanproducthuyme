import { NextRequest, NextResponse } from "next/server";
import {
  AiProxyError,
  assertPayloadSize,
  callAiEngine,
  toErrorNextResponse,
} from "@/lib/ai/proxy";
import { createScanLog } from "@/lib/ai/scan-logger";
import {
  aggregateMultiFrameVotes,
  getSimilarityThreshold,
} from "@/lib/ai/voting";
import {
  NO_MATCH_MESSAGE,
  SINGLE_SCAN_MAX_FRAMES,
  SINGLE_SCAN_MIN_FRAMES,
} from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleDbError } from "@/lib/validation/catalog";
import type {
  AiEmbedSingleResponse,
  ProductVariantOption,
  ScanFamilyCandidate,
  SingleScanApiResponse,
} from "@/types/ai";
import type { Json, MatchedProductFamilyRpc } from "@/types/database";

function extractUploadedFiles(formData: FormData): File[] {
  const fromImages = formData
    .getAll("images")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (fromImages.length > 0) {
    return fromImages;
  }
  return formData
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

export async function POST(request: NextRequest) {
  try {
    const startMs = performance.now();
    const formData = await request.formData();
    const files = extractUploadedFiles(formData);

    if (
      files.length < SINGLE_SCAN_MIN_FRAMES ||
      files.length > SINGLE_SCAN_MAX_FRAMES
    ) {
      throw new AiProxyError(
        400,
        "VALIDATION_ERROR",
        `Cần từ ${SINGLE_SCAN_MIN_FRAMES} đến ${SINGLE_SCAN_MAX_FRAMES} ảnh hợp lệ để quét đơn.`,
        {
          reason: "INVALID_IMAGE",
          min_frames: SINGLE_SCAN_MIN_FRAMES,
          max_frames: SINGLE_SCAN_MAX_FRAMES,
          received: files.length,
        }
      );
    }

    assertPayloadSize(files);

    const forwardForm = new FormData();
    files.forEach((file, index) => {
      forwardForm.append(
        "images",
        file,
        file.name || `frame-${index}.jpg`
      );
    });

    const aiResult = await callAiEngine<AiEmbedSingleResponse>(
      "/ai/v1/embed-single",
      {
        method: "POST",
        body: forwardForm,
      }
    );

    const supabaseAdmin = createAdminClient();
    const acceptedVectors = aiResult.frames
      .filter((f) => f.accepted && Array.isArray(f.embedding))
      .map((f) => f.embedding as number[]);

    const rpcMatch = async (
      embedding: number[]
    ): Promise<MatchedProductFamilyRpc[]> => {
      const { data, error } = await supabaseAdmin.rpc(
        "match_product_families",
        {
          query_embedding: embedding,
          match_threshold: 0.0,
          match_count: 10,
        }
      );
      if (error) {
        handleDbError(error);
      }
      return data ?? [];
    };

    const [frameMatches, meanMatches] = await Promise.all([
      Promise.all(acceptedVectors.map((vec) => rpcMatch(vec))),
      rpcMatch(aiResult.mean_embedding),
    ]);

    const threshold = getSimilarityThreshold();
    const voting = aggregateMultiFrameVotes(
      frameMatches,
      meanMatches,
      threshold
    );

    const candidateFamilyIds = voting.candidates.map((c) => c.family_id);
    const categoryNames = new Map<string, string>();
    const variantsByFamily = new Map<string, ProductVariantOption[]>();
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

    if (candidateFamilyIds.length > 0) {
      const [
        { data: familiesData, error: famErr },
        { data: categoriesData, error: catErr },
        { data: variantsData, error: varErr },
      ] = await Promise.all([
        supabaseAdmin
          .from("product_families")
          .select("id, name, category_id, thumbnail_url, measure_type")
          .in("id", candidateFamilyIds)
          .eq("is_active", true),
        supabaseAdmin.from("categories").select("id, name"),
        supabaseAdmin
          .from("product_variants")
          .select(
            "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price"
          )
          .in("family_id", candidateFamilyIds)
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

    const hydratedCandidates: ScanFamilyCandidate[] = [];
    for (const voted of voting.candidates) {
      const fam = activeFamiliesMap.get(voted.family_id);
      if (!fam) {
        continue;
      }
      hydratedCandidates.push({
        rank: hydratedCandidates.length + 1,
        family_id: fam.id,
        family_name: fam.name,
        category_id: fam.category_id,
        category_name: categoryNames.get(fam.category_id) ?? "Chưa phân loại",
        thumbnail_url: fam.thumbnail_url,
        measure_type: fam.measure_type,
        similarity_score: voted.score,
        matched_angles_count: voted.matched_angles_count,
        voting_frames: voted.voting_frames,
        confidence_level: voted.confidence_level,
        variants: variantsByFamily.get(fam.id) ?? [],
      });
    }

    const finalResults = voting.below_threshold ? [] : hydratedCandidates;
    const totalLatencyMs = Math.max(
      1,
      Math.round(performance.now() - startMs)
    );

    const rawPredictionsPayload: Json = {
      results: voting.candidates.map((c) => ({
        family_id: c.family_id,
        family_name: c.family_name,
        similarity_score: c.score,
        measured_length_mm: null,
        measured_width_mm: null,
      })),
      threshold_used: voting.threshold_used,
      below_threshold: voting.below_threshold,
      frames_accepted: aiResult.frames_accepted,
      frames_rejected: aiResult.frames_rejected,
    };

    const scanLogId = await createScanLog({
      scan_mode: "single_multiview",
      latency_ms: totalLatencyMs,
      detected_count: 1,
      raw_predictions: rawPredictionsPayload,
    });

    const responsePayload: SingleScanApiResponse = {
      success: true,
      scan_mode: "single_multiview",
      scan_log_id: scanLogId,
      latency_ms: totalLatencyMs,
      frames_accepted: aiResult.frames_accepted,
      frames_rejected: aiResult.frames_rejected,
      accepted_frames: aiResult.frames_accepted,
      rejected_frames: aiResult.frames_rejected,
      below_threshold: voting.below_threshold,
      threshold_used: voting.threshold_used,
      confidence_level: voting.confidence_level,
      results: finalResults,
      candidates: finalResults,
      ...(voting.below_threshold ? { message: NO_MATCH_MESSAGE } : {}),
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
