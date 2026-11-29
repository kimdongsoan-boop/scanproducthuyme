import type { AngleTag, MeasureType, ScanMode } from "./database";

// ── Standardized Error Codes (FastAPI <-> Next.js <-> Client) ──
export type AiErrorCode =
  | "BLURRY_IMAGE"
  | "ARUCO_NOT_FOUND"
  | "AI_OFFLINE"
  | "PAYLOAD_TOO_LARGE"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

export interface AiErrorDetail {
  code: AiErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface AiErrorResponse {
  success: false;
  error_code: AiErrorCode;
  message: string;
  error: AiErrorDetail;
}

// ── AI Engine Internal Contracts (services/ai-engine Pydantic mirrors) ──
export interface AiHealthResponse {
  status: "ok" | "degraded";
  models_loaded: boolean;
  models_detail?: Record<string, boolean>;
  embedding_dim: 384;
  version: string;
}

export interface SingleFrameEmbedding {
  index: number;
  blur_score: number;
  accepted: boolean;
  embedding: number[] | null;
}

export interface AiEmbedSingleResponse {
  success: true;
  frames: SingleFrameEmbedding[];
  mean_embedding: number[];
  frames_accepted: number;
  frames_rejected: number;
  latency_ms: number;
}

export interface AiExtractSampleResponse {
  success: true;
  angle_tag: AngleTag;
  blur_score: number;
  glare_ratio: number;
  is_acceptable: boolean;
  quality_warnings: string[];
  embedding: number[] | null;
  crop_preview_base64: string | null;
  latency_ms: number;
}

export interface BoundingBoxNorm {
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
}

export interface RotatedBoxNorm {
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
}

export interface TableDetectionRaw {
  det_id: number;
  bbox_norm: BoundingBoxNorm;
  rotated_box_norm: RotatedBoxNorm;
  length_mm: number | null;
  width_mm: number | null;
  embedding: number[];
}

export interface AiAnalyzeTableResponse {
  success: true;
  aruco_detected: boolean;
  aruco_markers_found: number;
  detected_marker_ids: number[];
  pixel_per_mm: number | null;
  detections: TableDetectionRaw[];
  warped_image_base64: string;
  latency_ms: number;
}

// ── Next.js BFF Gateway <-> PWA Client Contracts ──
export type ConfidenceLevel = "high" | "medium" | "low";

export interface ProductVariantOption {
  variant_id: string;
  sku_code: string;
  variant_label: string;
  length_mm: number | null;
  width_mm: number | null;
  diameter_mm: number | null;
  unit: string;
  price: number;
}

export interface ScanFamilyCandidate {
  rank: number;
  family_id: string;
  family_name: string;
  category_id: string;
  category_name: string;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  similarity_score: number;
  matched_angles_count: number;
  voting_frames?: number;
  confidence_level?: ConfidenceLevel;
  variants: ProductVariantOption[];
}

export interface SingleScanApiResponse {
  success: true;
  scan_mode: Extract<ScanMode, "single_multiview">;
  scan_log_id: string | null;
  latency_ms: number;
  frames_accepted: number;
  frames_rejected: number;
  accepted_frames: number;
  rejected_frames: number;
  below_threshold: boolean;
  threshold_used: number;
  confidence_level: ConfidenceLevel;
  results: ScanFamilyCandidate[];
  candidates: ScanFamilyCandidate[];
  message?: string;
}

export interface TableDetectionMatched {
  det_id: number;
  bbox_norm: BoundingBoxNorm;
  rotated_box_norm: RotatedBoxNorm;
  length_mm: number | null;
  width_mm: number | null;
  matched: boolean;
  below_threshold: boolean;
  confidence_level: ConfidenceLevel;
  dimension_error_mm: number | null;
  selected_family: ScanFamilyCandidate | null;
  selected_variant: ProductVariantOption | null;
  alternatives: ScanFamilyCandidate[];
}

export interface TablePosGroupedItem {
  line_key: string;
  family_id: string;
  family_name: string;
  thumbnail_url: string | null;
  variant_id: string | null;
  variant_label: string;
  unit: string;
  unit_price: number;
  quantity: number;
  subtotal: number;
  line_total: number;
  det_ids: number[];
  measured_mm: {
    length_mm: number | null;
    width_mm: number | null;
  };
  similarity_score: number;
  confidence_score: number;
  confidence_level: ConfidenceLevel;
  needs_review: boolean;
  variants: ProductVariantOption[];
  alternatives: ScanFamilyCandidate[];
}

export interface MultiScanApiResponse {
  success: true;
  scan_mode: Extract<ScanMode, "multi_table">;
  scan_log_id: string | null;
  latency_ms: number;
  aruco_detected: boolean;
  aruco_markers_found: number;
  pixel_per_mm: number | null;
  threshold_used: number;
  unmatched_count: number;
  warped_image_base64: string;
  detections: TableDetectionMatched[];
  pos_items: TablePosGroupedItem[];
  message?: string;
}

export interface OnboardingEmbedApiResponse {
  success: true;
  angle_tag: AngleTag;
  blur_score: number;
  glare_ratio: number;
  is_acceptable: boolean;
  quality_warnings: string[];
  embedding: number[] | null;
  sample_image_url: string | null;
  crop_preview_base64: string | null;
  embedding_id?: string;
  latency_ms: number;
}
