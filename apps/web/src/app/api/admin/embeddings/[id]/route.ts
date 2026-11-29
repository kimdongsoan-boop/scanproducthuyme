import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { STORAGE_BUCKET_PRODUCT_IMAGES } from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  extractStorageObjectPath,
  handleDbError,
  parseUuidParam,
} from "@/lib/validation/catalog";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const embeddingId = parseUuidParam(id, "id");

    const supabaseAdmin = createAdminClient();
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("product_embeddings")
      .select("id, sample_image_url")
      .eq("id", embeddingId)
      .maybeSingle();

    if (fetchError) {
      handleDbError(fetchError);
    }
    if (!existing) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy vector mẫu để xóa."
      );
    }

    const { error: deleteError } = await supabaseAdmin
      .from("product_embeddings")
      .delete()
      .eq("id", embeddingId);

    if (deleteError) {
      handleDbError(deleteError);
    }

    const storagePath = extractStorageObjectPath(existing.sample_image_url);
    if (storagePath) {
      const { error: storageError } = await supabaseAdmin.storage
        .from(STORAGE_BUCKET_PRODUCT_IMAGES)
        .remove([storagePath]);
      if (storageError) {
        console.warn("[EMBEDDING_DELETE_STORAGE_CLEANUP]", storageError.message);
      }
    }

    return NextResponse.json(
      { deleted: true, id: embeddingId },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
