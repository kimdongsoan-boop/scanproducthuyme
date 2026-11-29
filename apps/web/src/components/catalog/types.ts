import type { ProductVariantOption } from "@/types/ai";
import type { MeasureType } from "@/types/database";

export interface CatalogCategoryDto {
  id: string;
  name: string;
  slug: string;
  display_order: number;
}

export interface CatalogVariantDto {
  id: string;
  family_id: string;
  sku_code: string;
  variant_label: string;
  length_mm: number | null;
  width_mm: number | null;
  diameter_mm: number | null;
  unit: string;
  price: number;
}

export interface CatalogFamilyDto {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  variants: CatalogVariantDto[];
  min_price: number | null;
  max_price: number | null;
  variant_count: number;
}

export interface CatalogApiResponse {
  categories: CatalogCategoryDto[];
  families: CatalogFamilyDto[];
  total: number;
}

export function toProductVariantOption(
  variant: CatalogVariantDto
): ProductVariantOption {
  return {
    variant_id: variant.id,
    sku_code: variant.sku_code,
    variant_label: variant.variant_label,
    length_mm: variant.length_mm,
    width_mm: variant.width_mm,
    diameter_mm: variant.diameter_mm,
    unit: variant.unit,
    price: variant.price,
  };
}
