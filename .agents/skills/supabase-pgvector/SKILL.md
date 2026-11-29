---
name: supabase-pgvector
description: >-
  Use this skill when writing or modifying supabase/schema.sql, database migrations,
  pgvector HNSW indexes, PostgreSQL RPC functions (match_product_families,
  match_variant_by_dimensions), Row Level Security (RLS) policies, or Supabase
  clients and queries under apps/web/src/lib/supabase/. Enforces @supabase/ssr
  (client.ts, server.ts, admin.ts), VECTOR(384) embeddings, similarity threshold
  0.72, family-level grouping, and admin route protection.
---

# Supabase & pgvector Skill

## 1. Quy tắc Supabase SDK (`@supabase/ssr`)

- **BẮT BUỘC** dùng `@supabase/ssr` cho browser/server cookie-based auth.
- **TUYỆT ĐỐI KHÔNG** dùng `@supabase/auth-helpers-nextjs` (đã lỗi thời).
- Phải tách biệt rõ **3 file** trong `apps/web/src/lib/supabase/`:

| File | Hàm tạo & Key dùng | Phạm vi sử dụng |
| :--- | :--- | :--- |
| `client.ts` | `createBrowserClient` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | Client Components (`/admin/login`, public UI nếu cần) |
| `server.ts` | `createServerClient` với `cookies()` từ `next/headers` (`ANON_KEY`) | Server Components, Server Actions, Route Handlers cần context auth user & RLS |
| `admin.ts` | `createClient` từ `@supabase/supabase-js` (`SUPABASE_SERVICE_ROLE_KEY`, `persistSession: false`) | **CHỈ server-side** (ghi `scan_logs` từ `/api/scan/*`, upload storage/insert embeddings sau khi đã verify admin). KHÔNG import ở Client! |

- Tạo `apps/web/src/middleware.ts` (gọi helper trong `lib/supabase/middleware.ts`) để refresh session và bảo vệ toàn bộ route `/admin/*` (ngoại trừ `/admin/login`): kiểm tra `user` + query `users.role === 'admin'`, nếu không hợp lệ thì redirect về `/admin/login`.

---

## 2. Schema chuẩn (`supabase/schema.sql`)

### 2.1 Extensions & 6 Bảng cố định
Mở rộng: `pgcrypto`, `vector`, `pg_trgm`.
Chỉ sử dụng đúng **6 bảng** đã khóa trong `SPEC.md` (không tự ý thêm bảng `orders`, `inventory`, v.v. ở MVP):
1. `users` (`id`, `email`, `role IN ('admin', 'staff')`, `created_at`)
2. `categories` (`id`, `name`, `slug`, `display_order`, `created_at`)
3. `product_families` (`id`, `category_id`, `name`, `description`, `thumbnail_url`, `measure_type IN ('length_width', 'diameter', 'teeth_count', 'none')`, `is_active`, `created_at`) + GIN trigram index trên `name`.
4. `product_variants` (`id`, `family_id`, `sku_code`, `variant_label`, `length_mm`, `width_mm`, `diameter_mm`, `unit`, `price INTEGER` VNĐ, `is_active`, `created_at`).
5. `product_embeddings` (`id`, `family_id`, `embedding vector(384) NOT NULL`, `angle_tag IN ('top', 'side', 'angled_45', 'closeup', 'other')`, `sample_image_url`, `created_at`).
6. `scan_logs` (`id`, `scan_mode IN ('single_multiview', 'multi_table')`, `latency_ms`, `detected_count`, `raw_predictions JSONB`, `confirmed_items JSONB`, `is_corrected`, `created_at`).

### 2.2 Chỉ mục Vector HNSW (`VECTOR(384)`)
```sql
CREATE INDEX idx_embeddings_hnsw
    ON product_embeddings
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);
```
- Luôn đảm bảo vector truyền vào query đã được **L2-normalized** ở AI Engine để `<=>` (cosine distance) cho độ chính xác tối ưu.

---

## 3. RPC `match_product_families` (Lọc 0.72 + Gom điểm theo `family_id`)

Một `product_family` có từ 3–5 vector góc chụp khác nhau trong `product_embeddings`. Nếu chỉ `ORDER BY pe.embedding <=> query_embedding LIMIT 3` mà không gom nhóm, cả 3 kết quả trả về có thể là 3 góc của cùng một linh kiện!

**Quy chuẩn bắt buộc cho `match_product_families`:**
- Tham số mặc định: `match_threshold FLOAT DEFAULT 0.72`, `match_count INT DEFAULT 3`.
- Chỉ xét `pf.is_active = true`.
- Gom nhóm theo `family_id` (lấy cosine similarity cao nhất của family đó qua `MAX(1 - (pe.embedding <=> query_embedding))` hoặc `DISTINCT ON`), lọc `>= match_threshold`, rồi mới sắp xếp giảm dần và `LIMIT match_count`.

```sql
CREATE OR REPLACE FUNCTION match_product_families(
    query_embedding vector(384),
    match_threshold FLOAT DEFAULT 0.72,
    match_count INT DEFAULT 3
)
RETURNS TABLE (
    family_id UUID,
    family_name TEXT,
    category_name TEXT,
    thumbnail_url TEXT,
    measure_type TEXT,
    similarity_score FLOAT
)
LANGUAGE sql
STABLE
AS $$
    WITH family_scores AS (
        SELECT
            pf.id AS family_id,
            pf.name AS family_name,
            c.name AS category_name,
            pf.thumbnail_url,
            pf.measure_type,
            MAX(1.0 - (pe.embedding <=> query_embedding)) AS similarity_score
        FROM product_embeddings pe
        JOIN product_families pf ON pf.id = pe.family_id
        JOIN categories c ON c.id = pf.category_id
        WHERE pf.is_active = true
        GROUP BY pf.id, pf.name, c.name, pf.thumbnail_url, pf.measure_type
    )
    SELECT
        family_id,
        family_name,
        category_name,
        thumbnail_url,
        measure_type,
        similarity_score
    FROM family_scores
    WHERE similarity_score >= match_threshold
    ORDER BY similarity_score DESC
    LIMIT match_count;
$$;
```

> **Lưu ý hiệu năng HNSW:** Khi quy mô ≤ vài nghìn vector, `MAX` + `GROUP BY` với HNSW (hoặc lấy top `k * 5` candidate embeddings bằng `ORDER BY pe.embedding <=> query_embedding LIMIT match_count * 5` trong CTE trước khi `GROUP BY family_id`) đảm bảo Postgres sử dụng HNSW index scan thay vì sequential scan. Khi viết production query, ưu tiên CTE pre-filter `ORDER BY pe.embedding <=> query_embedding ASC LIMIT 30` rồi mới `GROUP BY family_id` và lọc `>= match_threshold`!

### RPC phụ: `match_variant_by_dimensions`
Dùng cho chế độ quét bàn sau khi đã xác định `family_id`: tính tổng sai lệch `COALESCE(ABS(pv.length_mm - p_length_mm), 0) + COALESCE(ABS(pv.width_mm - p_width_mm), 0) + COALESCE(ABS(pv.diameter_mm - p_diameter_mm), 0)` trên `pv.is_active = true`, sắp xếp tăng dần để chọn biến thể kích thước gần nhất.

---

## 4. Chính sách RLS (Row Level Security)

Bật RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`) trên **toàn bộ 6 bảng** và tạo helper `is_admin()`:

```sql
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.users
        WHERE id = auth.uid() AND role = 'admin'
    );
$$;
```

Quy tắc phân quyền cho từng bảng:
- `categories`, `product_families`, `product_variants`:
  - `SELECT`: cho phép `anon` và `authenticated` **CHỈ KHI `is_active = true`** (với `categories` cho đọc toàn bộ để render bộ lọc `/catalog`).
  - `INSERT`, `UPDATE`, `DELETE`: chỉ `public.is_admin()`.
  - Admin cần đọc cả item `is_active = false` trong `/admin/products` → bổ sung policy `SELECT` cho `public.is_admin()`.
- `product_embeddings`:
  - `SELECT`, `INSERT`, `UPDATE`, `DELETE`: chỉ `public.is_admin()` (hoặc `service_role` từ Gateway Route Handler khi chạy RPC/nạp mẫu). Không public bảng vector ra `anon`.
- `users`:
  - `SELECT`: user chỉ đọc dòng của chính mình (`id = auth.uid()`) hoặc `public.is_admin()`. Không cho client tự sửa `role`.
- `scan_logs`:
  - `SELECT`: chỉ `public.is_admin()` (phục vụ `/admin/analytics`).
  - `INSERT`, `UPDATE`: chỉ thực hiện từ server-side qua `admin.ts` (`service_role` bypass RLS) trong Next.js Route Handlers/Server Actions, không mở write trực tiếp cho `anon`.

---

## 5. Checklist kiểm tra trước khi hoàn thành

- [ ] `supabase/schema.sql` chạy idempotent/sạch từ đầu đến cuối trên Supabase SQL Editor không lỗi extension/index?
- [ ] Đã dùng `@supabase/ssr` và tách đủ 3 file `client.ts`, `server.ts`, `admin.ts`?
- [ ] `match_product_families` đã lọc `>= 0.72` và gom điểm theo `family_id` (không trả trùng 1 family nhiều lần)?
- [ ] Tất cả 6 bảng đã bật RLS và `/admin/*` được bảo vệ cả ở `middleware.ts` lẫn RLS?
