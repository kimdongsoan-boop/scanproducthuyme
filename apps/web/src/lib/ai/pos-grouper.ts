import type {
  ConfidenceLevel,
  TableDetectionMatched,
  TablePosGroupedItem,
} from "@/types/ai";

const DIMENSION_ERROR_REVIEW_MM = 3.0;

export interface PosGroupingResult {
  posItems: TablePosGroupedItem[];
  unmatchedCount: number;
}

interface PosAccumulator {
  item: TablePosGroupedItem;
  lengthSum: number;
  lengthCount: number;
  widthSum: number;
  widthCount: number;
  minConfidence: number;
  hasMediumOrLow: boolean;
  hasHighDimError: boolean;
}

function rankConfidence(level: ConfidenceLevel): number {
  if (level === "high") return 2;
  if (level === "medium") return 1;
  return 0;
}

export function groupDetectionsToPosItems(
  detections: TableDetectionMatched[]
): PosGroupingResult {
  const groups = new Map<string, PosAccumulator>();
  let unmatchedCount = 0;

  for (const det of detections) {
    if (!det.matched || det.below_threshold || !det.selected_family) {
      unmatchedCount += 1;
      continue;
    }

    const family = det.selected_family;
    const variant = det.selected_variant;
    const lineKey = variant
      ? `${family.family_id}::${variant.variant_id}`
      : `${family.family_id}::no-variant`;

    const unitPrice = variant?.price ?? 0;
    const hasHighDimError =
      det.dimension_error_mm !== null &&
      det.dimension_error_mm > DIMENSION_ERROR_REVIEW_MM;
    const isNeedsReview =
      det.confidence_level !== "high" || hasHighDimError || variant === null;

    const existing = groups.get(lineKey);
    if (!existing) {
      const lengthSum = det.length_mm ?? 0;
      const lengthCount = det.length_mm !== null ? 1 : 0;
      const widthSum = det.width_mm ?? 0;
      const widthCount = det.width_mm !== null ? 1 : 0;

      groups.set(lineKey, {
        item: {
          line_key: lineKey,
          family_id: family.family_id,
          family_name: family.family_name,
          thumbnail_url: family.thumbnail_url,
          variant_id: variant?.variant_id ?? null,
          variant_label: variant?.variant_label ?? "Chưa có biến thể",
          unit: variant?.unit ?? "cái",
          unit_price: unitPrice,
          quantity: 1,
          subtotal: unitPrice,
          line_total: unitPrice,
          det_ids: [det.det_id],
          measured_mm: {
            length_mm: det.length_mm,
            width_mm: det.width_mm,
          },
          similarity_score: family.similarity_score,
          confidence_score: family.similarity_score,
          confidence_level: det.confidence_level,
          needs_review: isNeedsReview,
          variants: family.variants,
          alternatives: det.alternatives,
        },
        lengthSum,
        lengthCount,
        widthSum,
        widthCount,
        minConfidence: family.similarity_score,
        hasMediumOrLow: det.confidence_level !== "high",
        hasHighDimError,
      });
      continue;
    }

    existing.item.quantity += 1;
    existing.item.subtotal = existing.item.unit_price * existing.item.quantity;
    existing.item.line_total = existing.item.subtotal;
    existing.item.det_ids.push(det.det_id);

    if (det.length_mm !== null) {
      existing.lengthSum += det.length_mm;
      existing.lengthCount += 1;
    }
    if (det.width_mm !== null) {
      existing.widthSum += det.width_mm;
      existing.widthCount += 1;
    }

    existing.minConfidence = Math.min(
      existing.minConfidence,
      family.similarity_score
    );
    existing.item.similarity_score = existing.minConfidence;
    existing.item.confidence_score = existing.minConfidence;

    if (
      rankConfidence(det.confidence_level) <
      rankConfidence(existing.item.confidence_level)
    ) {
      existing.item.confidence_level = det.confidence_level;
    }

    existing.hasMediumOrLow =
      existing.hasMediumOrLow || det.confidence_level !== "high";
    existing.hasHighDimError = existing.hasHighDimError || hasHighDimError;
    existing.item.needs_review =
      existing.hasMediumOrLow ||
      existing.hasHighDimError ||
      variant === null;

    existing.item.measured_mm = {
      length_mm:
        existing.lengthCount > 0
          ? Math.round((existing.lengthSum / existing.lengthCount) * 10) / 10
          : null,
      width_mm:
        existing.widthCount > 0
          ? Math.round((existing.widthSum / existing.widthCount) * 10) / 10
          : null,
    };
  }

  return {
    posItems: Array.from(groups.values()).map((acc) => acc.item),
    unmatchedCount,
  };
}
