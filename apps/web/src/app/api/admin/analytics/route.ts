import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleDbError } from "@/lib/validation/catalog";
import type {
  ConfirmedPosEntry,
  RawPredictionEntry,
  ScanMode,
} from "@/types/database";

const DATE_PARAM_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseRawPredictions(raw: unknown): RawPredictionEntry[] {
  if (typeof raw !== "object" || raw === null) {
    return [];
  }
  const results = (raw as { results?: unknown }).results;
  if (!Array.isArray(results)) {
    return [];
  }
  return results.filter(
    (entry): entry is RawPredictionEntry =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { family_id?: unknown }).family_id === "string"
  );
}

function parseConfirmedItems(confirmed: unknown): ConfirmedPosEntry[] {
  if (typeof confirmed !== "object" || confirmed === null) {
    return [];
  }
  const items = (confirmed as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    return [];
  }
  return items.filter(
    (entry): entry is ConfirmedPosEntry =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { family_id?: unknown }).family_id === "string"
  );
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();

    const searchParams = request.nextUrl.searchParams;
    const fromDate = searchParams.get("from")?.trim() ?? "";
    const toDate = searchParams.get("to")?.trim() ?? "";
    const modeParam = searchParams.get("mode")?.trim() ?? "";
    const formatParam = searchParams.get("format")?.trim() ?? "json";

    if (fromDate && !DATE_PARAM_REGEX.test(fromDate)) {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Tham số 'from' phải theo định dạng YYYY-MM-DD."
      );
    }
    if (toDate && !DATE_PARAM_REGEX.test(toDate)) {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Tham số 'to' phải theo định dạng YYYY-MM-DD."
      );
    }
    if (
      modeParam &&
      modeParam !== "single_multiview" &&
      modeParam !== "multi_table"
    ) {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Tham số 'mode' chỉ nhận 'single_multiview' hoặc 'multi_table'."
      );
    }
    if (formatParam !== "json" && formatParam !== "csv") {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Tham số 'format' chỉ nhận 'json' hoặc 'csv'."
      );
    }

    const supabaseAdmin = createAdminClient();
    let logsQuery = supabaseAdmin
      .from("scan_logs")
      .select(
        "id, scan_mode, latency_ms, detected_count, raw_predictions, confirmed_items, is_corrected, created_at"
      )
      .order("created_at", { ascending: false });

    if (fromDate) {
      logsQuery = logsQuery.gte("created_at", `${fromDate}T00:00:00.000Z`);
    }
    if (toDate) {
      logsQuery = logsQuery.lte("created_at", `${toDate}T23:59:59.999Z`);
    }
    if (modeParam) {
      logsQuery = logsQuery.eq("scan_mode", modeParam as ScanMode);
    }

    const { data: logsRaw, error: logsError } = await logsQuery;
    if (logsError) {
      handleDbError(logsError);
    }

    const logs = logsRaw ?? [];

    if (formatParam === "csv") {
      const header = [
        "scan_id",
        "created_at",
        "scan_mode",
        "latency_ms",
        "detected_count",
        "top1_predicted_family",
        "top1_similarity",
        "confirmed_families",
        "is_corrected",
      ].join(",");

      const rows = logs.map((log) => {
        const predictions = parseRawPredictions(log.raw_predictions);
        const confirmed = parseConfirmedItems(log.confirmed_items);
        const top1 = predictions[0];
        const confirmedNames = confirmed
          .map((item) => `${item.variant_label} (x${item.quantity})`)
          .join(" | ");

        return [
          escapeCsvCell(log.id),
          escapeCsvCell(log.created_at),
          escapeCsvCell(log.scan_mode),
          escapeCsvCell(log.latency_ms),
          escapeCsvCell(log.detected_count),
          escapeCsvCell(top1?.family_name ?? ""),
          escapeCsvCell(top1?.similarity_score ?? ""),
          escapeCsvCell(confirmedNames),
          escapeCsvCell(log.is_corrected),
        ].join(",");
      });

      const csvBody = `\uFEFF${[header, ...rows].join("\r\n")}`;
      return new NextResponse(csvBody, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="scanproduct-analytics.csv"',
        },
      });
    }

    let confirmedScans = 0;
    let top1Hits = 0;
    let top3Hits = 0;
    let correctedConfirmedCount = 0;

    let totalLatency = 0;
    let singleLatencySum = 0;
    let singleCount = 0;
    let multiLatencySum = 0;
    let multiCount = 0;

    const correctionStats = new Map<
      string,
      { family_id: string; family_name: string; correction_count: number }
    >();

    for (const log of logs) {
      totalLatency += log.latency_ms;
      if (log.scan_mode === "single_multiview") {
        singleLatencySum += log.latency_ms;
        singleCount += 1;
      } else {
        multiLatencySum += log.latency_ms;
        multiCount += 1;
      }

      const predictions = parseRawPredictions(log.raw_predictions);
      const confirmed = parseConfirmedItems(log.confirmed_items);

      if (log.is_corrected) {
        const targetPrediction = predictions[0];
        const targetFamilyId =
          targetPrediction?.family_id ?? confirmed[0]?.family_id;
        if (targetFamilyId) {
          const existing = correctionStats.get(targetFamilyId) ?? {
            family_id: targetFamilyId,
            family_name:
              targetPrediction?.family_name ?? "Nhóm chưa xác định",
            correction_count: 0,
          };
          existing.correction_count += 1;
          correctionStats.set(targetFamilyId, existing);
        }
      }

      if (confirmed.length === 0) {
        continue;
      }

      confirmedScans += 1;
      if (log.is_corrected) {
        correctedConfirmedCount += 1;
      }

      const predictedIds = predictions.map((p) => p.family_id);
      const confirmedFamilyIds = Array.from(
        new Set(confirmed.map((item) => item.family_id))
      );

      const isTop1Match =
        !log.is_corrected &&
        predictedIds.length > 0 &&
        confirmedFamilyIds.every((fid) =>
          log.scan_mode === "single_multiview"
            ? fid === predictedIds[0]
            : predictedIds.includes(fid)
        );

      const top3Pool =
        log.scan_mode === "single_multiview"
          ? predictedIds.slice(0, 3)
          : predictedIds;
      const isTop3Match =
        isTop1Match ||
        confirmedFamilyIds.every((fid) => top3Pool.includes(fid));

      if (isTop1Match) {
        top1Hits += 1;
      }
      if (isTop3Match) {
        top3Hits += 1;
      }
    }

    const mostCorrectedFamilies = Array.from(correctionStats.values())
      .sort((a, b) => b.correction_count - a.correction_count)
      .slice(0, 10);

    return NextResponse.json(
      {
        total_scans: logs.length,
        confirmed_scans: confirmedScans,
        top1_accuracy:
          confirmedScans > 0
            ? roundOneDecimal((top1Hits / confirmedScans) * 100)
            : 0,
        top3_accuracy:
          confirmedScans > 0
            ? roundOneDecimal((top3Hits / confirmedScans) * 100)
            : 0,
        correction_rate:
          confirmedScans > 0
            ? roundOneDecimal((correctedConfirmedCount / confirmedScans) * 100)
            : 0,
        avg_latency_ms:
          logs.length > 0 ? Math.round(totalLatency / logs.length) : 0,
        avg_latency_single_ms:
          singleCount > 0 ? Math.round(singleLatencySum / singleCount) : 0,
        avg_latency_multi_ms:
          multiCount > 0 ? Math.round(multiLatencySum / multiCount) : 0,
        most_corrected_families: mostCorrectedFamilies,
      },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
