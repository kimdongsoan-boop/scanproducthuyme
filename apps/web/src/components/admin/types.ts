import type { AngleTag, MeasureType } from "@/types/database";

export interface AdminCategoryDto {
  id: string;
  name: string;
  slug: string;
  display_order: number;
  created_at: string;
}

export interface AdminFamilySummaryDto {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  is_active: boolean;
  created_at: string;
  variant_count: number;
  embedding_count: number;
  min_price: number | null;
  max_price: number | null;
}

export interface AdminFamilyDto {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  is_active: boolean;
  created_at: string;
}

export interface AdminVariantDto {
  id: string;
  family_id: string;
  sku_code: string;
  variant_label: string;
  length_mm: number | null;
  width_mm: number | null;
  diameter_mm: number | null;
  unit: string;
  price: number;
  is_active: boolean;
  created_at: string;
}

export interface AdminEmbeddingDto {
  id: string;
  family_id: string;
  angle_tag: AngleTag;
  sample_image_url: string | null;
  created_at: string;
}

export interface AdminFamilyDetailResponse {
  family: AdminFamilyDto;
  variants: AdminVariantDto[];
  embeddings: AdminEmbeddingDto[];
}

export const MEASURE_TYPE_LABELS: Record<MeasureType, string> = {
  length_width: "Dài × Rộng (mm)",
  diameter: "Đường kính (Ø)",
  teeth_count: "Số răng / Cỡ chuẩn",
  none: "Không đo kích thước",
};

export const ANGLE_TAG_LABELS: Record<AngleTag, string> = {
  top: "Mặt trên",
  angled_45: "Nghiêng 45°",
  side: "Mặt hông",
  closeup: "Cận cảnh",
  other: "Góc khác",
};

export interface AdminCorrectedFamilyStat {
  family_id: string;
  family_name: string;
  correction_count: number;
}

export interface AdminAnalyticsResponse {
  total_scans: number;
  confirmed_scans: number;
  top1_accuracy: number;
  top3_accuracy: number;
  correction_rate: number;
  avg_latency_ms: number;
  avg_latency_single_ms: number;
  avg_latency_multi_ms: number;
  most_corrected_families: AdminCorrectedFamilyStat[];
}
