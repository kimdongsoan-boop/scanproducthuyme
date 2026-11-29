import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { STORAGE_BUCKET_PRODUCT_IMAGES } from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  extractStorageObjectPath,
  handleDbError,
  parseJsonBody,
  parseUuidParam,
  updateFamilySchema,
} from "@/lib/validation/catalog";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const familyId = parseUuidParam(id, "id");

    const supabaseAdmin = createAdminClient();
    const { data: family, error: famError } = await supabaseAdmin
      .from("product_families")
      .select(
        "id, category_id, name, description, thumbnail_url, measure_type, is_active, created_at"
      )
      .eq("id", familyId)
      .maybeSingle();

    if (famError) {
      handleDbError(famError);
    }
    if (!family) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy nhóm sản phẩm."
      );
    }

    const [
      { data: variants, error: varError },
      { data: embeddings, error: embError },
    ] = await Promise.all([
      supabaseAdmin
        .from("product_variants")
        .select(
          "id, family_id, sku_code, variant_label, length_mm, width_mm, diameter_mm, unit, price, is_active, created_at"
        )
        .eq("family_id", familyId)
        .order("price", { ascending: true }),
      supabaseAdmin
        .from("product_embeddings")
        .select("id, family_id, angle_tag, sample_image_url, created_at")
        .eq("family_id", familyId)
        .order("created_at", { ascending: true }),
    ]);

    if (varError) {
      handleDbError(varError);
    }
    if (embError) {
      handleDbError(embError);
    }

    return NextResponse.json(
      {
        family,
        variants: variants ?? [],
        embeddings: embeddings ?? [],
      },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const familyId = parseUuidParam(id, "id");

    const body = await parseJsonBody(request, updateFamilySchema);
    const supabaseAdmin = createAdminClient();

    const { data: updated, error } = await supabaseAdmin
      .from("product_families")
      .update(body)
      .eq("id", familyId)
      .select(
        "id, category_id, name, description, thumbnail_url, measure_type, is_active, created_at"
      )
      .maybeSingle();

    if (error) {
      handleDbError(error);
    }
    if (!updated) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy nhóm sản phẩm để cập nhật."
      );
    }

    return NextResponse.json({ family: updated }, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const familyId = parseUuidParam(id, "id");

    const supabaseAdmin = createAdminClient();
    const [
      { data: existingFamily, error: fetchError },
      { data: existingEmbeddings, error: embFetchError },
    ] = await Promise.all([
      supabaseAdmin
        .from("product_families")
        .select("id, thumbnail_url")
        .eq("id", familyId)
        .maybeSingle(),
      supabaseAdmin
        .from("product_embeddings")
        .select("sample_image_url")
        .eq("family_id", familyId),
    ]);

    if (fetchError) {
      handleDbError(fetchError);
    }
    if (embFetchError) {
      handleDbError(embFetchError);
    }
    if (!existingFamily) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy nhóm sản phẩm để xóa."
      );
    }

    const { error: deleteError } = await supabaseAdmin
      .from("product_families")
      .delete()
      .eq("id", familyId);

    if (deleteError) {
      handleDbError(deleteError);
    }

    // Best-effort storage cleanup (never fails DB deletion)
    const storagePaths = new Set<string>();
    const thumbPath = extractStorageObjectPath(existingFamily.thumbnail_url);
    if (thumbPath) {
      storagePaths.add(thumbPath);
    }
    for (const emb of existingEmbeddings ?? []) {
      const samplePath = extractStorageObjectPath(emb.sample_image_url);
      if (samplePath) {
        storagePaths.add(samplePath);
      }
    }

    if (storagePaths.size > 0) {
      const { error: storageError } = await supabaseAdmin.storage
        .from(STORAGE_BUCKET_PRODUCT_IMAGES)
        .remove(Array.from(storagePaths));
      if (storageError) {
        console.warn("[FAMILY_DELETE_STORAGE_CLEANUP]", storageError.message);
      }
    }

    return NextResponse.json({ deleted: true, id: familyId }, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
