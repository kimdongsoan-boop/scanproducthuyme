import { z } from "zod";
import { AiProxyError } from "@/lib/ai/proxy";
import {
  DINOV2_EMBEDDING_DIM,
  STORAGE_BUCKET_PRODUCT_IMAGES,
} from "@/lib/constants";

export const uuidParamSchema = z
  .string()
  .uuid("Tham số ID không đúng định dạng UUID.");

export function toVietnameseSlug(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Tên danh mục không được để trống.").max(120),
  slug: z.string().trim().min(1).max(120).optional(),
  display_order: z.number().int().min(0).default(0),
});

export const variantItemSchema = z.object({
  sku_code: z.string().trim().min(1, "Mã SKU không được để trống.").max(64),
  variant_label: z
    .string()
    .trim()
    .min(1, "Nhãn kích thước không được để trống.")
    .max(120),
  length_mm: z.number().nonnegative().nullable().optional(),
  width_mm: z.number().nonnegative().nullable().optional(),
  diameter_mm: z.number().nonnegative().nullable().optional(),
  unit: z.string().trim().min(1).max(20).default("cái"),
  price: z.number().int("Giá bán phải là số nguyên VNĐ.").min(0),
  is_active: z.boolean().default(true),
});

export const embeddingInputSchema = z.object({
  embedding: z
    .array(z.number().finite())
    .length(
      DINOV2_EMBEDDING_DIM,
      `Vector đặc trưng phải có đúng ${DINOV2_EMBEDDING_DIM} chiều.`
    ),
  angle_tag: z
    .enum(["top", "side", "angled_45", "closeup", "other"])
    .default("other"),
  sample_image_url: z.string().url().nullable().optional(),
});

export const createFamilySchema = z.object({
  category_id: uuidParamSchema,
  name: z.string().trim().min(1, "Tên nhóm sản phẩm không được để trống.").max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  thumbnail_url: z.string().url().nullable().optional(),
  measure_type: z
    .enum(["length_width", "diameter", "teeth_count", "none"])
    .default("none"),
  is_active: z.boolean().default(true),
  variants: z.array(variantItemSchema).optional(),
  embeddings: z.array(embeddingInputSchema).optional(),
});

export const updateFamilySchema = z
  .object({
    category_id: uuidParamSchema.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    thumbnail_url: z.string().url().nullable().optional(),
    measure_type: z
      .enum(["length_width", "diameter", "teeth_count", "none"])
      .optional(),
    is_active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Cần ít nhất 1 trường để cập nhật nhóm sản phẩm.",
  });

export const createSingleVariantSchema = variantItemSchema.extend({
  family_id: uuidParamSchema,
});

export const createBulkVariantsSchema = z.object({
  family_id: uuidParamSchema,
  variants: z.array(variantItemSchema).min(1).max(200),
});

export const createVariantsSchema = z.union([
  createBulkVariantsSchema,
  createSingleVariantSchema,
]);

export type VariantItemInput = z.infer<typeof variantItemSchema>;

export function normalizeCreateVariantsPayload(
  payload: z.infer<typeof createVariantsSchema>
): { family_id: string; variants: VariantItemInput[] } {
  if ("variants" in payload) {
    return { family_id: payload.family_id, variants: payload.variants };
  }
  const { family_id, ...singleVariant } = payload;
  return { family_id, variants: [singleVariant] };
}

export const updateVariantSchema = variantItemSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Cần ít nhất 1 trường để cập nhật biến thể.",
  });

export function parseUuidParam(value: string, fieldName = "id"): string {
  const parsed = uuidParamSchema.safeParse(value);
  if (!parsed.success) {
    throw new AiProxyError(
      400,
      "VALIDATION_ERROR",
      `Tham số '${fieldName}' không đúng định dạng UUID.`
    );
  }
  return parsed.data;
}

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Invalid JSON";
    throw new AiProxyError(
      400,
      "VALIDATION_ERROR",
      "Request body phải là JSON hợp lệ.",
      { reason: detail }
    );
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AiProxyError(
      422,
      "VALIDATION_ERROR",
      "Dữ liệu đầu vào không hợp lệ.",
      { issues: parsed.error.issues }
    );
  }

  return parsed.data;
}

interface PostgresLikeError {
  code?: string;
  message: string;
  details?: string | null;
}

export function handleDbError(error: PostgresLikeError): never {
  if (error.code === "23505") {
    throw new AiProxyError(
      409,
      "VALIDATION_ERROR",
      "Dữ liệu bị trùng (slug hoặc mã SKU đã tồn tại).",
      { pg_code: error.code, detail: error.message }
    );
  }

  if (error.code === "23503") {
    throw new AiProxyError(
      400,
      "VALIDATION_ERROR",
      "Tham chiếu khóa ngoại không tồn tại hoặc đang được bản ghi khác sử dụng.",
      { pg_code: error.code, detail: error.message }
    );
  }

  if (error.code === "23514" || error.code === "22P02") {
    throw new AiProxyError(400, "VALIDATION_ERROR", error.message, {
      pg_code: error.code,
    });
  }

  throw new AiProxyError(
    500,
    "INTERNAL_ERROR",
    `Lỗi cơ sở dữ liệu: ${error.message}`
  );
}

export function extractStorageObjectPath(
  publicUrl: string | null | undefined
): string | null {
  if (!publicUrl) {
    return null;
  }
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET_PRODUCT_IMAGES}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) {
    return null;
  }
  const rawPath = publicUrl.slice(idx + marker.length).split("?")[0];
  return rawPath ? decodeURIComponent(rawPath) : null;
}
