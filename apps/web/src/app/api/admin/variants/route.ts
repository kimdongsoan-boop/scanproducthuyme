import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createVariantsSchema,
  handleDbError,
  normalizeCreateVariantsPayload,
  parseJsonBody,
} from "@/lib/validation/catalog";

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();

    const parsed = await parseJsonBody(request, createVariantsSchema);
    const { family_id, variants } = normalizeCreateVariantsPayload(parsed);

    const supabaseAdmin = createAdminClient();
    const { data: family, error: famError } = await supabaseAdmin
      .from("product_families")
      .select("id")
      .eq("id", family_id)
      .maybeSingle();

    if (famError) {
      handleDbError(famError);
    }
    if (!family) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy nhóm sản phẩm tương ứng với family_id."
      );
    }

    const rowsToInsert = variants.map((variant) => ({
      family_id,
      sku_code: variant.sku_code,
      variant_label: variant.variant_label,
      length_mm: variant.length_mm ?? null,
      width_mm: variant.width_mm ?? null,
      diameter_mm: variant.diameter_mm ?? null,
      unit: variant.unit,
      price: variant.price,
      is_active: variant.is_active,
    }));

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("product_variants")
      .insert(rowsToInsert)
      .select(
        "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price, is_active, created_at"
      );

    if (insertError) {
      handleDbError(insertError);
    }

    const createdList = inserted ?? [];
    return NextResponse.json(
      {
        variants: createdList,
        count: createdList.length,
      },
      { status: 201 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
