import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  handleDbError,
  parseJsonBody,
  parseUuidParam,
  updateVariantSchema,
} from "@/lib/validation/catalog";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const variantId = parseUuidParam(id, "id");

    const body = await parseJsonBody(request, updateVariantSchema);
    const supabaseAdmin = createAdminClient();

    const { data: updated, error } = await supabaseAdmin
      .from("product_variants")
      .update(body)
      .eq("id", variantId)
      .select(
        "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price, is_active, created_at"
      )
      .maybeSingle();

    if (error) {
      handleDbError(error);
    }
    if (!updated) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy biến thể để cập nhật."
      );
    }

    return NextResponse.json({ variant: updated }, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const variantId = parseUuidParam(id, "id");

    const supabaseAdmin = createAdminClient();
    const { data: deleted, error } = await supabaseAdmin
      .from("product_variants")
      .delete()
      .eq("id", variantId)
      .select("id")
      .maybeSingle();

    if (error) {
      handleDbError(error);
    }
    if (!deleted) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy biến thể để xóa."
      );
    }

    return NextResponse.json({ deleted: true, id: variantId }, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
