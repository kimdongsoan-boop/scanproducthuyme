import { NextRequest, NextResponse, connection } from "next/server";
import { toErrorNextResponse } from "@/lib/ai/proxy";
import { createClient as createServerSupabaseClient } from "@/lib/supabase/server";
import { handleDbError, parseUuidParam } from "@/lib/validation/catalog";
import type { MeasureType } from "@/types/database";

interface PublicVariantDto {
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

interface PublicFamilyDto {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  variants: PublicVariantDto[];
  min_price: number | null;
  max_price: number | null;
  variant_count: number;
}

export async function GET(request: NextRequest) {
  await connection();

  try {
    const searchParams = request.nextUrl.searchParams;
    const rawQuery = searchParams.get("q")?.trim() ?? "";
    const rawCategoryId = searchParams.get("category_id")?.trim() ?? "";
    const categoryId = rawCategoryId
      ? parseUuidParam(rawCategoryId, "category_id")
      : null;

    const supabase = await createServerSupabaseClient();

    const { data: categories, error: catError } = await supabase
      .from("categories")
      .select("id, name, slug, display_order")
      .order("display_order", { ascending: true });

    if (catError) {
      handleDbError(catError);
    }

    const categoryMap = new Map(
      (categories ?? []).map((cat) => [cat.id, cat.name])
    );

    let familyQuery = supabase
      .from("product_families")
      .select(
        "id, category_id, name, description, thumbnail_url, measure_type, created_at"
      )
      .eq("is_active", true)
      .order("name", { ascending: true });

    if (categoryId) {
      familyQuery = familyQuery.eq("category_id", categoryId);
    }

    const { data: familiesRaw, error: famError } = await familyQuery;
    if (famError) {
      handleDbError(famError);
    }

    const familyList = familiesRaw ?? [];
    const familyIds = familyList.map((f) => f.id);

    const variantsByFamily = new Map<string, PublicVariantDto[]>();
    if (familyIds.length > 0) {
      const { data: variantsRaw, error: varError } = await supabase
        .from("product_variants")
        .select(
          "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price"
        )
        .eq("is_active", true)
        .in("family_id", familyIds)
        .order("price", { ascending: true });

      if (varError) {
        handleDbError(varError);
      }

      for (const variant of variantsRaw ?? []) {
        const list = variantsByFamily.get(variant.family_id) ?? [];
        list.push(variant);
        variantsByFamily.set(variant.family_id, list);
      }
    }

    const needle = rawQuery.toLowerCase();
    const families: PublicFamilyDto[] = [];

    for (const family of familyList) {
      const variants = variantsByFamily.get(family.id) ?? [];

      if (needle) {
        const familyMatch =
          family.name.toLowerCase().includes(needle) ||
          (family.description?.toLowerCase().includes(needle) ?? false);
        const variantMatch = variants.some(
          (v) =>
            v.sku_code.toLowerCase().includes(needle) ||
            v.variant_label.toLowerCase().includes(needle)
        );
        if (!familyMatch && !variantMatch) {
          continue;
        }
      }

      const prices = variants.map((v) => v.price);
      families.push({
        id: family.id,
        category_id: family.category_id,
        category_name: categoryMap.get(family.category_id) ?? "Chưa phân loại",
        name: family.name,
        description: family.description,
        thumbnail_url: family.thumbnail_url,
        measure_type: family.measure_type,
        variants,
        min_price: prices.length > 0 ? Math.min(...prices) : null,
        max_price: prices.length > 0 ? Math.max(...prices) : null,
        variant_count: variants.length,
      });
    }

    return NextResponse.json(
      {
        categories: categories ?? [],
        families,
        total: families.length,
      },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
