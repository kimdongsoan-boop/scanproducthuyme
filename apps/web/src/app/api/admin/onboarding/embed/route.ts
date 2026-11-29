import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AiProxyError,
  assertPayloadSize,
  callAiEngine,
  toErrorNextResponse,
} from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import {
  DINOV2_EMBEDDING_DIM,
  STORAGE_BUCKET_PRODUCT_IMAGES,
} from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  AiExtractSampleResponse,
  OnboardingEmbedApiResponse,
} from "@/types/ai";

const onboardingMetaSchema = z.object({
  angle_tag: z
    .enum(["top", "side", "angled_45", "closeup", "other"])
    .default("other"),
  family_id: z.string().uuid().optional(),
});

function resolveImageMeta(file: File): { ext: string; contentType: string } {
  if (file.type === "image/png") {
    return { ext: "png", contentType: "image/png" };
  }
  return { ext: "jpg", contentType: "image/jpeg" };
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();

    const formData = await request.formData();
    const rawFile = formData.get("image") ?? formData.get("file");

    if (!(rawFile instanceof File) || rawFile.size === 0) {
      throw new AiProxyError(
        400,
        "VALIDATION_ERROR",
        "Vui lòng tải lên 1 ảnh mẫu hợp lệ."
      );
    }

    const rawAngleTag = formData.get("angle_tag");
    const rawFamilyId = formData.get("family_id");

    const parsedMeta = onboardingMetaSchema.safeParse({
      angle_tag:
        typeof rawAngleTag === "string" && rawAngleTag.trim() !== ""
          ? rawAngleTag.trim()
          : undefined,
      family_id:
        typeof rawFamilyId === "string" && rawFamilyId.trim() !== ""
          ? rawFamilyId.trim()
          : undefined,
    });

    if (!parsedMeta.success) {
      throw new AiProxyError(
        422,
        "VALIDATION_ERROR",
        "Tham số angle_tag hoặc family_id không hợp lệ.",
        { issues: parsedMeta.error.flatten().fieldErrors }
      );
    }

    assertPayloadSize([rawFile]);

    const forwardForm = new FormData();
    forwardForm.append("image", rawFile, rawFile.name || "sample.jpg");
    forwardForm.append("angle_tag", parsedMeta.data.angle_tag);

    const aiResult = await callAiEngine<AiExtractSampleResponse>(
      "/ai/v1/extract-sample",
      {
        method: "POST",
        body: forwardForm,
      }
    );

    let sampleImageUrl: string | null = null;
    let embeddingId: string | undefined;

    if (
      aiResult.embedding &&
      aiResult.embedding.length === DINOV2_EMBEDDING_DIM
    ) {
      const supabaseAdmin = createAdminClient();
      const { ext, contentType } = resolveImageMeta(rawFile);
      const folder = parsedMeta.data.family_id ?? "temp";
      const storagePath = `samples/${folder}/${crypto.randomUUID()}.${ext}`;
      const bytes = new Uint8Array(await rawFile.arrayBuffer());

      const { error: uploadError } = await supabaseAdmin.storage
        .from(STORAGE_BUCKET_PRODUCT_IMAGES)
        .upload(storagePath, bytes, {
          contentType,
          upsert: false,
        });

      if (uploadError) {
        throw new AiProxyError(
          500,
          "INTERNAL_ERROR",
          `Không thể lưu ảnh mẫu lên Supabase Storage: ${uploadError.message}`
        );
      }

      const { data: publicUrlData } = supabaseAdmin.storage
        .from(STORAGE_BUCKET_PRODUCT_IMAGES)
        .getPublicUrl(storagePath);
      sampleImageUrl = publicUrlData.publicUrl;

      if (parsedMeta.data.family_id) {
        const { data: insertedRow, error: insertError } = await supabaseAdmin
          .from("product_embeddings")
          .insert({
            family_id: parsedMeta.data.family_id,
            embedding: aiResult.embedding,
            angle_tag: parsedMeta.data.angle_tag,
            sample_image_url: sampleImageUrl,
          })
          .select("id")
          .single();

        if (insertError) {
          await supabaseAdmin.storage
            .from(STORAGE_BUCKET_PRODUCT_IMAGES)
            .remove([storagePath]);
          throw new AiProxyError(
            400,
            "VALIDATION_ERROR",
            `Không thể lưu vector mẫu vào database: ${insertError.message}`
          );
        }

        embeddingId = insertedRow.id;
      }
    }

    const responsePayload: OnboardingEmbedApiResponse = {
      success: true,
      angle_tag: aiResult.angle_tag,
      blur_score: aiResult.blur_score,
      glare_ratio: aiResult.glare_ratio,
      is_acceptable: aiResult.is_acceptable,
      quality_warnings: aiResult.quality_warnings,
      embedding: aiResult.embedding,
      sample_image_url: sampleImageUrl,
      crop_preview_base64: aiResult.crop_preview_base64,
      ...(embeddingId ? { embedding_id: embeddingId } : {}),
      latency_ms: aiResult.latency_ms,
    };

    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
