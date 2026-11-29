import { NextRequest, NextResponse } from "next/server";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createFamilySchema,
  handleDbError,
  parseJsonBody,
  parseUuidParam,
} from "@/lib/validation/catalog";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();

    const searchParams = request.nextUrl.searchParams;
    const rawQuery = searchParams.get("q")?.trim() ?? "";
    const rawCategoryId = searchParams.get("category_id")?.trim() ?? "";
    const rawIsActive = searchParams.get("is_active")?.trim() ?? "";

    const categoryId = rawCategoryId
      ? parseUuidParam(rawCategoryId, "category_id")
      : null;

    let activeFilter: boolean | null = null;
    if (rawIsActive === "true") {
      activeFilter = true;
    } else if (rawIsActive === "false") {
      activeFilter = false;
    } else if (rawIsActive !== "") {
      throw new AiProxyError(
        400,
        "VALIDATION_ERROR",
        "Tham số 'is_active' chỉ nhận giá trị 'true' hoặc 'false'."
      );
    }

    const supabaseAdmin = createAdminClient();

    const { data: categories, error: catError } = await supabaseAdmin
      .from("categories")
      .select("id, name");
    if (catError) {
      handleDbError(catError);
    }
    const categoryMap = new Map(
      (categories ?? []).map((cat) => [cat.id, cat.name])
    );

    let famQuery = supabaseAdmin
      .from("product_families")
      .select(
        "id, category_id, name, description, thumbnail_url, measure_type, is_active, created_at"
      )
      .order("created_at", { ascending: false });

    if (categoryId) {
      famQuery = famQuery.eq("category_id", categoryId);
    }
    if (activeFilter !== null) {
      famQuery = famQuery.eq("is_active", activeFilter);
    }

    const { data: familiesRaw, error: famError } = await famQuery;
    if (famError) {
      handleDbError(famError);
    }

    const needle = rawQuery.toLowerCase();
    const filteredFamilies = (familiesRaw ?? []).filter((fam) => {
      if (!needle) {
        return true;
      }
      return (
        fam.name.toLowerCase().includes(needle) ||
        (fam.description?.toLowerCase().includes(needle) ?? false)
      );
    });

    const familyIds = filteredFamilies.map((f) => f.id);
    const variantStats = new Map<
      string,
      { count: number; minPrice: number | null; maxPrice: number | null }
    >();
    const embeddingCounts = new Map<string, number>();

    if (familyIds.length > 0) {
      const [{ data: variantsRaw, error: varErr }, { data: embRaw, error: embErr }] =
        await Promise.all([
          supabaseAdmin
            .from("product_variants")
            .select("family_id, price")
            .in("family_id", familyIds),
          supabaseAdmin
            .from("product_embeddings")
            .select("family_id")
            .in("family_id", familyIds),
        ]);

      if (varErr) {
        handleDbError(varErr);
      }
      if (embErr) {
        handleDbError(embErr);
      }

      for (const variant of variantsRaw ?? []) {
        const existing = variantStats.get(variant.family_id) ?? {
          count: 0,
          minPrice: null,
          maxPrice: null,
        };
        existing.count += 1;
        existing.minPrice =
          existing.minPrice === null
            ? variant.price
            : Math.min(existing.minPrice, variant.price);
        existing.maxPrice =
          existing.maxPrice === null
            ? variant.price
            : Math.max(existing.maxPrice, variant.price);
        variantStats.set(variant.family_id, existing);
      }

      for (const emb of embRaw ?? []) {
        embeddingCounts.set(
          emb.family_id,
          (embeddingCounts.get(emb.family_id) ?? 0) + 1
        );
      }
    }

    const families = filteredFamilies.map((fam) => {
      const vStat = variantStats.get(fam.id);
      return {
        ...fam,
        category_name: categoryMap.get(fam.category_id) ?? "Chưa phân loại",
        variant_count: vStat?.count ?? 0,
        embedding_count: embeddingCounts.get(fam.id) ?? 0,
        min_price: vStat?.minPrice ?? null,
        max_price: vStat?.maxPrice ?? null,
      };
    });

    return NextResponse.json(
      { families, total: families.length },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();

    const body = await parseJsonBody(request, createFamilySchema);
    const supabaseAdmin = createAdminClient();

    const fallbackThumb =
      body.thumbnail_url ??
      body.embeddings?.find((e) => Boolean(e.sample_image_url))
        ?.sample_image_url ??
      null;

    const { data: createdFamily, error: famError } = await supabaseAdmin
      .from("product_families")
      .insert({
        category_id: body.category_id,
        name: body.name,
        description: body.description ?? null,
        thumbnail_url: fallbackThumb,
        measure_type: body.measure_type,
        is_active: body.is_active,
      })
      .select(
        "id, category_id, name, description, thumbnail_url, measure_type, is_active, created_at"
      )
      .single();

    if (famError) {
      handleDbError(famError);
    }

    let variantsCreated = 0;
    if (body.variants && body.variants.length > 0) {
      const variantRows = body.variants.map((variant) => ({
        family_id: createdFamily.id,
        sku_code: variant.sku_code,
        variant_label: variant.variant_label,
        length_mm: variant.length_mm ?? null,
        width_mm: variant.width_mm ?? null,
        diameter_mm: variant.diameter_mm ?? null,
        unit: variant.unit,
        price: variant.price,
        is_active: variant.is_active,
      }));

      const { error: varInsertError } = await supabaseAdmin
        .from("product_variants")
        .insert(variantRows);

      if (varInsertError) {
        await supabaseAdmin
          .from("product_families")
          .delete()
          .eq("id", createdFamily.id);
        handleDbError(varInsertError);
      }

      variantsCreated = variantRows.length;
    }

    let embeddingsCreated = 0;
    if (body.embeddings && body.embeddings.length > 0) {
      const embeddingRows = body.embeddings.map((item) => ({
        family_id: createdFamily.id,
        embedding: item.embedding,
        angle_tag: item.angle_tag,
        sample_image_url: item.sample_image_url ?? null,
      }));

      const { error: embInsertError } = await supabaseAdmin
        .from("product_embeddings")
        .insert(embeddingRows);

      if (embInsertError) {
        await supabaseAdmin
          .from("product_families")
          .delete()
          .eq("id", createdFamily.id);
        handleDbError(embInsertError);
      }

      embeddingsCreated = embeddingRows.length;
    }

    return NextResponse.json(
      {
        family: createdFamily,
        variants_created: variantsCreated,
        embeddings_created: embeddingsCreated,
      },
      { status: 201 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
