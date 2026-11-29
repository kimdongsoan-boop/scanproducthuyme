import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createCategorySchema,
  handleDbError,
  parseJsonBody,
  toVietnameseSlug,
} from "@/lib/validation/catalog";

export async function GET() {
  try {
    await requireAdmin();

    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from("categories")
      .select("id, name, slug, display_order, created_at")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      handleDbError(error);
    }

    return NextResponse.json({ categories: data ?? [] }, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();

    const body = await parseJsonBody(request, createCategorySchema);
    const computedSlug = toVietnameseSlug(body.slug ?? body.name);
    if (!computedSlug) {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Không thể tạo slug hợp lệ từ tên danh mục."
      );
    }

    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from("categories")
      .insert({
        name: body.name,
        slug: computedSlug,
        display_order: body.display_order,
      })
      .select("id, name, slug, display_order, created_at")
      .single();

    if (error) {
      handleDbError(error);
    }

    return NextResponse.json({ category: data }, { status: 201 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
