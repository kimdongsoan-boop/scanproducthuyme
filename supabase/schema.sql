-- =============================================================================
-- ScanProduct — Database Schema, HNSW Vector Index, RLS & Matching RPCs
-- =============================================================================
-- Ghi chú triển khai:
--   - Chạy idempotent trên Supabase SQL Editor (hỗ trợ chạy lại an toàn).
--   - Khóa cứng embedding dimension: VECTOR(384) (DINOv2-small ONNX).
--   - Storage Bucket: `product-images` (public read, chỉ admin write).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTENSIONS
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- -----------------------------------------------------------------------------
-- 2. TABLES & INDEXES
-- -----------------------------------------------------------------------------

-- 2.1 public.users (đồng bộ từ auth.users qua trigger)
CREATE TABLE IF NOT EXISTS public.users (
    id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email       TEXT UNIQUE NOT NULL,
    role        TEXT NOT NULL DEFAULT 'staff'
                    CHECK (role IN ('admin', 'staff')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email
    ON public.users (email);

-- Trigger tự động đồng bộ user mới từ auth.users sang public.users
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.users (id, email, role)
    VALUES (NEW.id, COALESCE(NEW.email, ''), 'staff')
    ON CONFLICT (id) DO UPDATE
        SET email = EXCLUDED.email;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- 2.2 public.categories
CREATE TABLE IF NOT EXISTS public.categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    slug            TEXT UNIQUE NOT NULL,
    display_order   INT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_categories_slug
    ON public.categories (slug);
CREATE INDEX IF NOT EXISTS idx_categories_order
    ON public.categories (display_order);

-- 2.3 public.product_families
CREATE TABLE IF NOT EXISTS public.product_families (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id     UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
    name            TEXT NOT NULL,
    description     TEXT,
    thumbnail_url   TEXT,
    measure_type    TEXT NOT NULL DEFAULT 'none'
                        CHECK (measure_type IN ('length_width', 'diameter', 'teeth_count', 'none')),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pf_category_id
    ON public.product_families (category_id);
CREATE INDEX IF NOT EXISTS idx_pf_active
    ON public.product_families (is_active)
    WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_pf_name_trgm
    ON public.product_families USING gin (name gin_trgm_ops);

-- 2.4 public.product_variants
CREATE TABLE IF NOT EXISTS public.product_variants (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id       UUID NOT NULL REFERENCES public.product_families(id) ON DELETE CASCADE,
    sku_code        TEXT UNIQUE NOT NULL,
    variant_label   TEXT NOT NULL,
    length_mm       DOUBLE PRECISION,
    width_mm        DOUBLE PRECISION,
    diameter_mm     DOUBLE PRECISION,
    unit            TEXT NOT NULL DEFAULT 'cái'
                        CHECK (char_length(trim(unit)) > 0),
    price           INTEGER NOT NULL CHECK (price >= 0),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pv_family_id
    ON public.product_variants (family_id);
CREATE INDEX IF NOT EXISTS idx_pv_family_active
    ON public.product_variants (family_id, is_active)
    WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_pv_dimensions
    ON public.product_variants (family_id, length_mm, width_mm, diameter_mm);

-- 2.5 public.product_embeddings (khóa cứng VECTOR(384))
CREATE TABLE IF NOT EXISTS public.product_embeddings (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id           UUID NOT NULL REFERENCES public.product_families(id) ON DELETE CASCADE,
    embedding           VECTOR(384) NOT NULL,
    angle_tag           TEXT NOT NULL DEFAULT 'other'
                            CHECK (angle_tag IN ('top', 'side', 'angled_45', 'closeup', 'other')),
    sample_image_url    TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_embeddings_hnsw
    ON public.product_embeddings
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS idx_product_embeddings_family_id
    ON public.product_embeddings (family_id);

-- 2.6 public.scan_logs
CREATE TABLE IF NOT EXISTS public.scan_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_mode       TEXT NOT NULL
                        CHECK (scan_mode IN ('single_multiview', 'multi_table')),
    latency_ms      INT NOT NULL CHECK (latency_ms >= 0),
    detected_count  INT NOT NULL DEFAULT 1,
    raw_predictions JSONB NOT NULL DEFAULT '{}'::jsonb,
    confirmed_items JSONB,
    is_corrected    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scan_logs_created_at
    ON public.scan_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_logs_scan_mode
    ON public.scan_logs (scan_mode);
CREATE INDEX IF NOT EXISTS idx_scan_logs_is_corrected
    ON public.scan_logs (is_corrected)
    WHERE is_corrected = TRUE;

-- -----------------------------------------------------------------------------
-- 3. HELPER CHỐNG ĐỆ QUY RLS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = auth.uid()
          AND role = 'admin'
    );
$$;

-- -----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_logs ENABLE ROW LEVEL SECURITY;

-- 4.1 public.users
DROP POLICY IF EXISTS "users_select_own_or_admin" ON public.users;
CREATE POLICY "users_select_own_or_admin"
    ON public.users FOR SELECT
    TO authenticated
    USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "users_admin_insert" ON public.users;
CREATE POLICY "users_admin_insert"
    ON public.users FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "users_admin_update" ON public.users;
CREATE POLICY "users_admin_update"
    ON public.users FOR UPDATE
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "users_admin_delete" ON public.users;
CREATE POLICY "users_admin_delete"
    ON public.users FOR DELETE
    TO authenticated
    USING (public.is_admin());

-- 4.2 public.categories
DROP POLICY IF EXISTS "categories_public_select" ON public.categories;
CREATE POLICY "categories_public_select"
    ON public.categories FOR SELECT
    TO anon, authenticated
    USING (TRUE);

DROP POLICY IF EXISTS "categories_admin_insert" ON public.categories;
CREATE POLICY "categories_admin_insert"
    ON public.categories FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_admin_update" ON public.categories;
CREATE POLICY "categories_admin_update"
    ON public.categories FOR UPDATE
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_admin_delete" ON public.categories;
CREATE POLICY "categories_admin_delete"
    ON public.categories FOR DELETE
    TO authenticated
    USING (public.is_admin());

-- 4.3 public.product_families
DROP POLICY IF EXISTS "product_families_public_select_active" ON public.product_families;
CREATE POLICY "product_families_public_select_active"
    ON public.product_families FOR SELECT
    TO anon, authenticated
    USING (is_active = TRUE);

DROP POLICY IF EXISTS "product_families_admin_select_all" ON public.product_families;
CREATE POLICY "product_families_admin_select_all"
    ON public.product_families FOR SELECT
    TO authenticated
    USING (public.is_admin());

DROP POLICY IF EXISTS "product_families_admin_insert" ON public.product_families;
CREATE POLICY "product_families_admin_insert"
    ON public.product_families FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "product_families_admin_update" ON public.product_families;
CREATE POLICY "product_families_admin_update"
    ON public.product_families FOR UPDATE
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "product_families_admin_delete" ON public.product_families;
CREATE POLICY "product_families_admin_delete"
    ON public.product_families FOR DELETE
    TO authenticated
    USING (public.is_admin());

-- 4.4 public.product_variants
DROP POLICY IF EXISTS "product_variants_public_select_active" ON public.product_variants;
CREATE POLICY "product_variants_public_select_active"
    ON public.product_variants FOR SELECT
    TO anon, authenticated
    USING (is_active = TRUE);

DROP POLICY IF EXISTS "product_variants_admin_select_all" ON public.product_variants;
CREATE POLICY "product_variants_admin_select_all"
    ON public.product_variants FOR SELECT
    TO authenticated
    USING (public.is_admin());

DROP POLICY IF EXISTS "product_variants_admin_insert" ON public.product_variants;
CREATE POLICY "product_variants_admin_insert"
    ON public.product_variants FOR INSERT
    TO authenticated
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "product_variants_admin_update" ON public.product_variants;
CREATE POLICY "product_variants_admin_update"
    ON public.product_variants FOR UPDATE
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "product_variants_admin_delete" ON public.product_variants;
CREATE POLICY "product_variants_admin_delete"
    ON public.product_variants FOR DELETE
    TO authenticated
    USING (public.is_admin());

-- 4.5 public.product_embeddings (chỉ admin & service_role)
DROP POLICY IF EXISTS "product_embeddings_admin_all" ON public.product_embeddings;
CREATE POLICY "product_embeddings_admin_all"
    ON public.product_embeddings FOR ALL
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- 4.6 public.scan_logs (chỉ admin đọc/sửa; Next.js server ghi bằng service_role)
DROP POLICY IF EXISTS "scan_logs_admin_all" ON public.scan_logs;
CREATE POLICY "scan_logs_admin_all"
    ON public.scan_logs FOR ALL
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- -----------------------------------------------------------------------------
-- 5. POSTGRESQL RPC FUNCTIONS
-- -----------------------------------------------------------------------------

-- 5.1 Tìm kiếm Cosine Similarity & gom điểm theo family_id
--     Giữ SECURITY INVOKER: chỉ service_role (Next.js Gateway) hoặc admin gọi được.
CREATE OR REPLACE FUNCTION public.match_product_families(
    query_embedding VECTOR(384),
    match_threshold DOUBLE PRECISION DEFAULT 0.72,
    match_count     INT DEFAULT 10
)
RETURNS TABLE (
    family_id            UUID,
    family_name          TEXT,
    category_id          UUID,
    thumbnail_url        TEXT,
    measure_type         TEXT,
    max_similarity       DOUBLE PRECISION,
    avg_similarity       DOUBLE PRECISION,
    matched_angles_count INT
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH nearest_embeddings AS (
        SELECT
            pe.family_id,
            (1.0 - (pe.embedding <=> query_embedding))::DOUBLE PRECISION AS similarity
        FROM public.product_embeddings pe
        ORDER BY pe.embedding <=> query_embedding ASC
        LIMIT GREATEST(match_count * 20, 200)
    )
    SELECT
        pf.id                                     AS family_id,
        pf.name                                   AS family_name,
        pf.category_id                            AS category_id,
        pf.thumbnail_url                          AS thumbnail_url,
        pf.measure_type                           AS measure_type,
        MAX(ne.similarity)::DOUBLE PRECISION      AS max_similarity,
        AVG(ne.similarity)::DOUBLE PRECISION      AS avg_similarity,
        COUNT(*)::INT                             AS matched_angles_count
    FROM nearest_embeddings ne
    JOIN public.product_families pf ON pf.id = ne.family_id
    WHERE pf.is_active = TRUE
      AND (match_threshold <= 0.0 OR ne.similarity >= match_threshold)
    GROUP BY pf.id, pf.name, pf.category_id, pf.thumbnail_url, pf.measure_type
    ORDER BY max_similarity DESC, avg_similarity DESC
    LIMIT match_count;
$$;

-- 5.2 Khớp biến thể theo kích thước mm (bất biến hướng xoay ngang/dọc)
CREATE OR REPLACE FUNCTION public.match_variant_by_dimensions(
    p_family_id UUID,
    p_length_mm DOUBLE PRECISION DEFAULT NULL,
    p_width_mm  DOUBLE PRECISION DEFAULT NULL
)
RETURNS TABLE (
    variant_id         UUID,
    sku_code           TEXT,
    variant_label      TEXT,
    length_mm          DOUBLE PRECISION,
    width_mm           DOUBLE PRECISION,
    diameter_mm        DOUBLE PRECISION,
    unit               TEXT,
    price              INTEGER,
    dimension_error_mm DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH target_dims AS (
        SELECT
            GREATEST(COALESCE(p_length_mm, p_width_mm), COALESCE(p_width_mm, p_length_mm)) AS target_long_mm,
            LEAST(COALESCE(p_length_mm, p_width_mm), COALESCE(p_width_mm, p_length_mm))    AS target_short_mm,
            CASE
                WHEN p_length_mm IS NOT NULL AND p_width_mm IS NOT NULL
                    THEN (p_length_mm + p_width_mm) / 2.0
                ELSE COALESCE(p_length_mm, p_width_mm)
            END AS target_diam_mm
    )
    SELECT
        pv.id               AS variant_id,
        pv.sku_code         AS sku_code,
        pv.variant_label    AS variant_label,
        pv.length_mm        AS length_mm,
        pv.width_mm         AS width_mm,
        pv.diameter_mm      AS diameter_mm,
        pv.unit             AS unit,
        pv.price            AS price,
        (
            CASE
                WHEN pf.measure_type = 'diameter'
                     AND pv.diameter_mm IS NOT NULL
                     AND td.target_diam_mm IS NOT NULL
                    THEN ABS(pv.diameter_mm - td.target_diam_mm)
                WHEN pv.length_mm IS NOT NULL
                     AND pv.width_mm IS NOT NULL
                     AND td.target_long_mm IS NOT NULL
                     AND td.target_short_mm IS NOT NULL
                    THEN ABS(GREATEST(pv.length_mm, pv.width_mm) - td.target_long_mm)
                       + ABS(LEAST(pv.length_mm, pv.width_mm) - td.target_short_mm)
                WHEN pv.length_mm IS NOT NULL AND td.target_long_mm IS NOT NULL
                    THEN ABS(pv.length_mm - td.target_long_mm)
                WHEN pv.width_mm IS NOT NULL AND td.target_short_mm IS NOT NULL
                    THEN ABS(pv.width_mm - td.target_short_mm)
                WHEN pv.diameter_mm IS NOT NULL AND td.target_diam_mm IS NOT NULL
                    THEN ABS(pv.diameter_mm - td.target_diam_mm)
                ELSE 999999.0
            END
        )::DOUBLE PRECISION AS dimension_error_mm
    FROM public.product_variants pv
    JOIN public.product_families pf ON pf.id = pv.family_id
    CROSS JOIN target_dims td
    WHERE pv.family_id = p_family_id
      AND pv.is_active = TRUE
      AND pf.is_active = TRUE
    ORDER BY dimension_error_mm ASC, pv.price ASC;
$$;

-- -----------------------------------------------------------------------------
-- 6. SUPABASE STORAGE BUCKET & POLICIES
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', TRUE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "product_images_public_read" ON storage.objects;
CREATE POLICY "product_images_public_read"
    ON storage.objects FOR SELECT
    TO anon, authenticated
    USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "product_images_admin_insert" ON storage.objects;
CREATE POLICY "product_images_admin_insert"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (bucket_id = 'product-images' AND public.is_admin());

DROP POLICY IF EXISTS "product_images_admin_update" ON storage.objects;
CREATE POLICY "product_images_admin_update"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (bucket_id = 'product-images' AND public.is_admin())
    WITH CHECK (bucket_id = 'product-images' AND public.is_admin());

DROP POLICY IF EXISTS "product_images_admin_delete" ON storage.objects;
CREATE POLICY "product_images_admin_delete"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (bucket_id = 'product-images' AND public.is_admin());
