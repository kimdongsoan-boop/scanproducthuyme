# SPEC.md — ScanProduct: AI-Powered Mechanical Parts Scanner

> **Phiên bản:** 1.0.0  
> **Ngày tạo:** 2026-11-29  
> **Trạng thái:** LOCKED — Đây là Single Source of Truth cho toàn bộ Giai đoạn 1 (MVP).  
> **Quy tắc:** KHÔNG được code bất kỳ tính năng nào ngoài phạm vi tài liệu này.

---

## Mục lục

1. [System Architecture & Folder Structure](#1-system-architecture--folder-structure)
2. [Database Schema (PostgreSQL + pgvector)](#2-database-schema-postgresql--pgvector)
3. [Strict API Contracts (JSON Schema)](#3-strict-api-contracts-json-schema)
4. [Core Business & AI Pipeline Rules](#4-core-business--ai-pipeline-rules)
5. [MVP Scope Guardrails (Out of Scope)](#5-mvp-scope-guardrails-out-of-scope)

---

## Các quyết định kiến trúc đã khóa cứng

| Quyết định            | Giá trị chốt                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Cấu trúc Repo**     | Monorepo gồm `apps/web` (Next.js PWA) và `services/ai-engine` (FastAPI Docker)                               |
| **Ranh giới gọi DB**  | Chỉ `apps/web` (Next.js Route Handlers / Server Actions) được gọi Supabase DB. `services/ai-engine` KHÔNG truy cập DB trực tiếp — chỉ nhận ảnh, trả vector/prediction, Frontend chịu trách nhiệm đọc/ghi DB. |
| **Model AI & Vector** | YOLOv8-OBB (ONNX) cho Object Detection + DINOv2-small `dinov2-vits14` (ONNX, VECTOR 384-dim) cho Feature Extraction |
| **Bảo mật AI Engine** | API Key header `X-AI-API-Key` + Next.js Route Handler (`/api/ai/*`) làm proxy. AI Engine KHÔNG expose trực tiếp ra internet — chỉ nhận request từ proxy. CORS chặt chỉ cho phép origin của Frontend. |

---

## 1. System Architecture & Folder Structure

### 1.1 Sơ đồ luồng dữ liệu (Data Flow)

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        CLIENT (Mobile Browser / PWA)                    │
│                                                                         │
│  ┌──────────┐   ┌──────────┐   ┌──────────┐   ┌──────────────────────┐ │
│  │  /scan   │   │  /pos    │   │ /catalog │   │  /admin/*            │ │
│  │ Camera   │   │ POS Cart │   │ Search   │   │ Login/Products/      │ │
│  │ Capture  │   │ Checkout │   │ Browse   │   │ Onboarding/Analytics │ │
│  └────┬─────┘   └──────────┘   └──────────┘   └──────────┬───────────┘ │
│       │  Canvas API: resize ≤800px, JPEG 80%              │             │
│       │  multipart/form-data (≤4 ảnh, ~60-100KB/ảnh)      │             │
└───────┼───────────────────────────────────────────────────┼─────────────┘
        │ HTTPS                                             │ HTTPS
        ▼                                                   ▼
┌───────────────────────────────────────────────────────────────────────┐
│              NEXT.JS SERVER (Vercel / Cloud)                          │
│                                                                       │
│  ┌─────────────────────┐    ┌──────────────────────────────────────┐  │
│  │ /api/ai/* (Proxy)   │    │ Server Actions / Route Handlers     │  │
│  │ X-AI-API-Key inject │    │ Supabase Client (DB + Auth + Store) │  │
│  └────────┬────────────┘    └──────────────┬─────────────────────┘  │
│           │                                │                         │
└───────────┼────────────────────────────────┼─────────────────────────┘
            │ HTTPS (Cloudflare Tunnel       │ HTTPS
            │ hoặc Tailscale Funnel)         │
            ▼                                ▼
┌──────────────────────────┐    ┌──────────────────────────────────────┐
│   AI ENGINE (Docker)     │    │        SUPABASE (Cloud)              │
│   FastAPI + ONNX Runtime │    │                                      │
│                          │    │  ┌────────────┐  ┌───────────────┐  │
│  ┌────────────────────┐  │    │  │ PostgreSQL │  │ Auth (Admin)  │  │
│  │ YOLOv8-OBB (ONNX)  │  │    │  │ + pgvector │  │ Email/Pass    │  │
│  │ Object Detection   │  │    │  └────────────┘  └───────────────┘  │
│  ├────────────────────┤  │    │  ┌────────────┐                     │
│  │ DINOv2-small (ONNX)│  │    │  │  Storage   │                     │
│  │ 384-dim Vectors     │  │    │  │  (Images)  │                     │
│  ├────────────────────┤  │    │  └────────────┘                     │
│  │ OpenCV Preprocess   │  │    │                                      │
│  │ CLAHE + Laplacian   │  │    └──────────────────────────────────────┘
│  │ ArUco + Homography  │  │
│  └────────────────────┘  │
│                          │
│  PC Local (Giai đoạn 1)  │
│  Cloud GPU (Giai đoạn 2) │
└──────────────────────────┘
```

### 1.2 Luồng xử lý chi tiết theo chế độ

#### Luồng A: Quét đơn đa góc (`POST /v1/scan/single`)

```
Client chụp 1-4 góc
    │
    ▼  resize ≤800px, JPEG 80%
Next.js Proxy (/api/ai/scan/single)
    │  inject X-AI-API-Key
    ▼
AI Engine nhận multipart images
    │
    ├─► Mỗi ảnh: Laplacian variance check
    │       │
    │       ├─ < 100.0 → đánh dấu blurry, bỏ qua
    │       │
    │       └─ ≥ 100.0 → CLAHE normalize
    │                │
    │                ▼
    │            DINOv2 extract → vector 384-dim
    │
    ▼  Tổng hợp vectors (mean pooling các ảnh nét)
Averaged vector
    │
    ▼  Trả về cho Next.js
Next.js Server Action: query pgvector
    │  cosine similarity search Top-3 families
    │  JOIN product_variants
    │
    ▼  Trả kết quả cho Client
Client hiển thị Result Bottom Sheet
```

#### Luồng B: Quét nhiều món (`POST /v1/scan/multi`)

```
Client chụp 1 ảnh mặt bàn (có ArUco mat)
    │
    ▼  resize ≤800px, JPEG 80%
Next.js Proxy (/api/ai/scan/multi)
    │
    ▼
AI Engine:
    │
    ├─► ArUco detection (4 markers A4)
    │       │
    │       ├─ < 4 markers → trả lỗi 422
    │       │
    │       └─ 4 markers → Homography warp
    │
    ├─► YOLOv8-OBB detection trên warped image
    │       │
    │       ▼
    │   Mỗi detected object:
    │       ├─ Crop → CLAHE → DINOv2 → vector 384-dim
    │       └─ Tính kích thước mm từ pixel ratio
    │
    ▼  Trả danh sách [{vector, bbox, length_mm, width_mm}, ...]
Next.js Server Action:
    │  Mỗi vector → pgvector cosine search
    │  Match variant gần kích thước mm nhất
    │  Gom nhóm trùng family_id
    │
    ▼  Trả kết quả cho Client
Client hiển thị Visual Verification + POS
```

#### Luồng C: Nạp mẫu AI (`POST /v1/onboarding/embed`)

```
Admin chụp 3-5 góc mẫu (có hướng dẫn UI)
    │
    ▼  resize ≤800px, JPEG 80%
Next.js Proxy (/api/ai/onboarding/embed)
    │
    ▼
AI Engine:
    │  Mỗi ảnh: Laplacian check → CLAHE → DINOv2
    │
    ▼  Trả [{vector_384, angle_tag}, ...]
Next.js Server Action:
    │  Upload ảnh → Supabase Storage
    │  INSERT vectors → product_embeddings
    │
    ▼  Confirm thành công
Client hiển thị: Bước 4 — Chạy thử quét
```

### 1.3 Cây thư mục chi tiết

```
scanproduct/                          # Monorepo root
├── SPEC.md                           # ★ File này — Single Source of Truth
├── README.md                         # Hướng dẫn setup & chạy dự án
├── .gitignore
├── .env.example                      # Template biến môi trường
│
├── apps/
│   └── web/                          # ── Next.js 14+ (App Router) ──
│       ├── package.json
│       ├── next.config.ts
│       ├── tailwind.config.ts
│       ├── tsconfig.json
│       ├── .env.local                # NEXT_PUBLIC_AI_API_URL, SUPABASE_*
│       │
│       ├── public/
│       │   ├── manifest.json         # PWA manifest
│       │   ├── sw.js                 # Service Worker (Serwist)
│       │   ├── icons/                # PWA icons 192x192, 512x512
│       │   └── aruco-mat.pdf         # Template in tấm lót ArUco A4
│       │
│       ├── src/
│       │   ├── app/                  # App Router
│       │   │   ├── layout.tsx        # Root layout + PWA meta
│       │   │   ├── page.tsx          # Redirect → /scan
│       │   │   │
│       │   │   ├── scan/
│       │   │   │   └── page.tsx      # Camera + Mode Switch + Result Sheet
│       │   │   │
│       │   │   ├── pos/
│       │   │   │   └── page.tsx      # POS Cart + Visual Verify + Footer
│       │   │   │
│       │   │   ├── catalog/
│       │   │   │   └── page.tsx      # Search + Category Filter + Grid
│       │   │   │
│       │   │   ├── admin/
│       │   │   │   ├── login/
│       │   │   │   │   └── page.tsx  # Email/Password login form
│       │   │   │   ├── products/
│       │   │   │   │   └── page.tsx  # CRUD Product Families & Variants
│       │   │   │   ├── onboarding/
│       │   │   │   │   └── page.tsx  # 4-step Stepper nạp mẫu AI
│       │   │   │   └── analytics/
│       │   │   │       └── page.tsx  # Scan accuracy dashboard
│       │   │   │
│       │   │   └── api/              # Route Handlers (Proxy + DB)
│       │   │       └── ai/
│       │   │           ├── scan/
│       │   │           │   ├── single/
│       │   │           │   │   └── route.ts   # Proxy → AI Engine
│       │   │           │   └── multi/
│       │   │           │       └── route.ts   # Proxy → AI Engine
│       │   │           └── onboarding/
│       │   │               └── embed/
│       │   │                   └── route.ts   # Proxy → AI Engine
│       │   │
│       │   ├── components/           # Shared UI Components
│       │   │   ├── camera/
│       │   │   │   ├── CameraViewport.tsx
│       │   │   │   ├── CaptureButton.tsx
│       │   │   │   ├── ModeSwitch.tsx
│       │   │   │   └── ArucoOverlay.tsx
│       │   │   ├── scan/
│       │   │   │   ├── ResultBottomSheet.tsx
│       │   │   │   ├── FamilyCard.tsx
│       │   │   │   └── VariantChips.tsx
│       │   │   ├── pos/
│       │   │   │   ├── PosItemRow.tsx
│       │   │   │   ├── PosFooter.tsx
│       │   │   │   └── VisualVerifyStrip.tsx
│       │   │   ├── catalog/
│       │   │   │   ├── SearchBar.tsx
│       │   │   │   ├── CategoryFilter.tsx
│       │   │   │   └── ProductGrid.tsx
│       │   │   ├── admin/
│       │   │   │   ├── FamilyTable.tsx
│       │   │   │   ├── VariantInlineEdit.tsx
│       │   │   │   └── OnboardingStepper.tsx
│       │   │   └── ui/               # Primitive UI (Button, Input, Modal...)
│       │   │
│       │   ├── lib/
│       │   │   ├── supabase/
│       │   │   │   ├── client.ts     # Browser Supabase client
│       │   │   │   ├── server.ts     # Server Supabase client
│       │   │   │   └── middleware.ts # Auth middleware cho /admin/*
│       │   │   ├── ai-proxy.ts       # Hàm gọi AI Engine qua Route Handler
│       │   │   ├── image-utils.ts    # Canvas resize, JPEG compress
│       │   │   └── constants.ts      # Hằng số shared (timeout, thresholds)
│       │   │
│       │   ├── stores/
│       │   │   ├── scan-store.ts     # Zustand: scan state, results
│       │   │   └── pos-store.ts      # Zustand: cart items, totals
│       │   │
│       │   └── types/
│       │       ├── api.ts            # Request/Response types (match API contracts)
│       │       ├── database.ts       # Supabase generated types
│       │       └── domain.ts         # ProductFamily, Variant, ScanResult...
│       │
│       └── supabase/
│           ├── migrations/           # SQL migration files
│           │   └── 001_initial_schema.sql
│           └── seed.sql              # Dữ liệu mẫu cho dev
│
├── services/
│   └── ai-engine/                    # ── FastAPI + ONNX Docker ──
│       ├── Dockerfile
│       ├── docker-compose.yml
│       ├── requirements.txt          # fastapi, uvicorn, opencv, onnxruntime, numpy, python-multipart
│       ├── .env                      # AI_API_KEY, MODEL_PATHS, CORS_ORIGINS
│       │
│       ├── app/
│       │   ├── main.py               # FastAPI app, CORS, lifespan (load models)
│       │   ├── config.py             # Pydantic Settings (env vars)
│       │   │
│       │   ├── api/
│       │   │   ├── __init__.py
│       │   │   ├── deps.py           # Dependency: verify X-AI-API-Key
│       │   │   └── v1/
│       │   │       ├── __init__.py
│       │   │       ├── router.py     # Include all v1 routers
│       │   │       ├── scan.py       # POST /v1/scan/single & /v1/scan/multi
│       │   │       └── onboarding.py # POST /v1/onboarding/embed
│       │   │
│       │   ├── services/
│       │   │   ├── __init__.py
│       │   │   ├── preprocessor.py   # CLAHE, Laplacian blur check, resize
│       │   │   ├── detector.py       # YOLOv8-OBB inference wrapper
│       │   │   ├── embedder.py       # DINOv2 inference wrapper
│       │   │   ├── aruco.py          # ArUco detect + Homography + mm calc
│       │   │   └── pipeline.py       # Orchestrator: scan_single, scan_multi, onboard
│       │   │
│       │   ├── models/               # ONNX model files (git-lfs hoặc download script)
│       │   │   ├── yolov8-obb.onnx
│       │   │   └── dinov2-vits14.onnx
│       │   │
│       │   └── schemas/
│       │       ├── __init__.py
│       │       └── responses.py      # Pydantic response models
│       │
│       └── tests/
│           ├── test_preprocessor.py
│           ├── test_detector.py
│           ├── test_embedder.py
│           └── test_pipeline.py
│
└── docs/                             # Tài liệu bổ sung
    ├── PRD.md                        # Bản PRD gốc
    └── aruco-setup-guide.md          # Hướng dẫn in & setup tấm lót ArUco
```

---

## 2. Database Schema (PostgreSQL + pgvector)

### 2.1 Bật extension

```sql
-- Chạy 1 lần trên Supabase SQL Editor
CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "vector";      -- pgvector
```

### 2.2 Bảng `users`

```sql
CREATE TABLE users (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email       TEXT NOT NULL UNIQUE,
    role        TEXT NOT NULL DEFAULT 'staff'
                    CHECK (role IN ('admin', 'staff')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index
CREATE INDEX idx_users_email ON users (email);
```

> **Ghi chú:** Xác thực qua Supabase Auth (Email/Password). Bảng `users` đồng bộ với `auth.users` qua trigger hoặc manual insert khi tạo tài khoản admin.

### 2.3 Bảng `categories`

```sql
CREATE TABLE categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    slug            TEXT NOT NULL UNIQUE,
    display_order   INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index
CREATE INDEX idx_categories_slug ON categories (slug);
CREATE INDEX idx_categories_order ON categories (display_order);
```

### 2.4 Bảng `product_families`

```sql
CREATE TABLE product_families (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id     UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    name            TEXT NOT NULL,
    description     TEXT,
    thumbnail_url   TEXT,
    measure_type    TEXT NOT NULL DEFAULT 'none'
                        CHECK (measure_type IN (
                            'length_width',   -- Ốc vít: dài x rộng
                            'diameter',       -- Vòng bi: đường kính
                            'teeth_count',    -- Bánh răng: số răng
                            'none'            -- Không đo kích thước
                        )),
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_pf_category ON product_families (category_id);
CREATE INDEX idx_pf_active ON product_families (is_active) WHERE is_active = true;
CREATE INDEX idx_pf_name_search ON product_families USING gin (name gin_trgm_ops);
```

> **Ghi chú:** Index `gin_trgm_ops` yêu cầu `CREATE EXTENSION IF NOT EXISTS "pg_trgm";` — hỗ trợ tìm kiếm fuzzy text trong `/catalog`.

### 2.5 Bảng `product_variants`

```sql
CREATE TABLE product_variants (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id       UUID NOT NULL REFERENCES product_families(id) ON DELETE CASCADE,
    sku_code        TEXT NOT NULL UNIQUE,
    variant_label   TEXT NOT NULL,          -- VD: "M8x30", "Z20 - Φ40mm"
    length_mm       DOUBLE PRECISION,       -- nullable
    width_mm        DOUBLE PRECISION,       -- nullable
    diameter_mm     DOUBLE PRECISION,       -- nullable
    unit            TEXT NOT NULL DEFAULT 'cái'
                        CHECK (unit IN ('cái', 'bộ', 'mét', 'kg')),
    price           INTEGER NOT NULL,       -- VNĐ (integer, không dùng float)
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_pv_family ON product_variants (family_id);
CREATE INDEX idx_pv_active ON product_variants (family_id, is_active)
    WHERE is_active = true;
CREATE INDEX idx_pv_dimensions ON product_variants (family_id, length_mm, width_mm, diameter_mm);
```

### 2.6 Bảng `product_embeddings`

```sql
CREATE TABLE product_embeddings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id       UUID NOT NULL REFERENCES product_families(id) ON DELETE CASCADE,
    embedding       vector(384) NOT NULL,   -- DINOv2-small output dimension
    angle_tag       TEXT NOT NULL
                        CHECK (angle_tag IN (
                            'top',          -- Mặt trên
                            'side',         -- Mặt hông
                            'angled_45',    -- Nghiêng 45°
                            'closeup',      -- Cận cảnh chi tiết
                            'other'         -- Góc khác
                        )),
    sample_image_url TEXT,                  -- URL ảnh mẫu trên Supabase Storage
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ★ HNSW Index cho Cosine Similarity search < 10ms
CREATE INDEX idx_embeddings_hnsw ON product_embeddings
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- Index phụ: lọc theo family
CREATE INDEX idx_embeddings_family ON product_embeddings (family_id);
```

### 2.7 Bảng `scan_logs`

```sql
CREATE TABLE scan_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_mode       TEXT NOT NULL
                        CHECK (scan_mode IN ('single_multiview', 'multi_table')),
    latency_ms      INTEGER NOT NULL,       -- Tổng thời gian xử lý (ms)
    detected_count  INTEGER NOT NULL DEFAULT 1,
    raw_predictions JSONB NOT NULL,
    -- Cấu trúc raw_predictions:
    -- {
    --   "results": [
    --     {
    --       "family_id": "uuid",
    --       "family_name": "string",
    --       "similarity_score": 0.85,
    --       "measured_length_mm": 30.0 | null,
    --       "measured_width_mm": 8.0 | null
    --     }
    --   ]
    -- }
    confirmed_items JSONB,
    -- Cấu trúc confirmed_items:
    -- {
    --   "items": [
    --     {
    --       "variant_id": "uuid",
    --       "variant_label": "M8x30",
    --       "family_id": "uuid",
    --       "quantity": 2,
    --       "unit_price": 3500,
    --       "subtotal": 7000
    --     }
    --   ]
    -- }
    is_corrected    BOOLEAN NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_sl_mode ON scan_logs (scan_mode);
CREATE INDEX idx_sl_created ON scan_logs (created_at DESC);
CREATE INDEX idx_sl_corrected ON scan_logs (is_corrected) WHERE is_corrected = true;
```

### 2.8 RPC Function: `match_product_families`

```sql
-- ★ Core vector search function — được gọi từ Next.js Server Action / Route Handler
CREATE OR REPLACE FUNCTION match_product_families(
    query_embedding   vector(384),
    similarity_threshold FLOAT DEFAULT 0.72,
    match_count       INT DEFAULT 3
)
RETURNS TABLE (
    family_id         UUID,
    family_name       TEXT,
    category_name     TEXT,
    thumbnail_url     TEXT,
    measure_type      TEXT,
    similarity_score  FLOAT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        pf.id                                    AS family_id,
        pf.name                                  AS family_name,
        c.name                                   AS category_name,
        pf.thumbnail_url                         AS thumbnail_url,
        pf.measure_type                          AS measure_type,
        1 - (pe.embedding <=> query_embedding)   AS similarity_score
    FROM product_embeddings pe
    JOIN product_families pf ON pf.id = pe.family_id
    JOIN categories c ON c.id = pf.category_id
    WHERE pf.is_active = true
    ORDER BY pe.embedding <=> query_embedding ASC   -- cosine distance ascending
    LIMIT match_count;
END;
$$;
```

> **Cách dùng từ Next.js (Supabase Client):**
> ```typescript
> const { data, error } = await supabase.rpc('match_product_families', {
>     query_embedding: averagedVector,  // number[384]
>     similarity_threshold: 0.72,
>     match_count: 3
> });
> ```

### 2.9 RPC Function: `match_variant_by_dimensions`

```sql
-- Dùng ở chế độ Quét bàn: sau khi match family, tìm variant gần kích thước đo được nhất
CREATE OR REPLACE FUNCTION match_variant_by_dimensions(
    p_family_id    UUID,
    p_length_mm    DOUBLE PRECISION DEFAULT NULL,
    p_width_mm     DOUBLE PRECISION DEFAULT NULL,
    p_diameter_mm  DOUBLE PRECISION DEFAULT NULL
)
RETURNS TABLE (
    variant_id      UUID,
    sku_code        TEXT,
    variant_label   TEXT,
    length_mm       DOUBLE PRECISION,
    width_mm        DOUBLE PRECISION,
    diameter_mm     DOUBLE PRECISION,
    unit            TEXT,
    price           INTEGER,
    dimension_diff  DOUBLE PRECISION   -- tổng sai lệch mm (để sort)
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        pv.id                           AS variant_id,
        pv.sku_code                     AS sku_code,
        pv.variant_label                AS variant_label,
        pv.length_mm                    AS length_mm,
        pv.width_mm                     AS width_mm,
        pv.diameter_mm                  AS diameter_mm,
        pv.unit                         AS unit,
        pv.price                        AS price,
        (
            COALESCE(ABS(pv.length_mm - p_length_mm), 0) +
            COALESCE(ABS(pv.width_mm - p_width_mm), 0) +
            COALESCE(ABS(pv.diameter_mm - p_diameter_mm), 0)
        )                               AS dimension_diff
    FROM product_variants pv
    WHERE pv.family_id = p_family_id
      AND pv.is_active = true
    ORDER BY dimension_diff ASC
    LIMIT 5;
END;
$$;
```

### 2.10 ERD (Entity-Relationship Diagram)

```
┌──────────────┐       ┌───────────────────┐       ┌───────────────────┐
│   categories │       │  product_families │       │  product_variants │
│──────────────│       │───────────────────│       │───────────────────│
│ id       PK  │◄──┐   │ id            PK  │◄──┐   │ id            PK  │
│ name         │   └──│ category_id   FK  │   └──│ family_id     FK  │
│ slug     UQ  │       │ name             │       │ sku_code      UQ  │
│ display_order│       │ description      │       │ variant_label     │
│ created_at   │       │ thumbnail_url    │       │ length_mm         │
└──────────────┘       │ measure_type     │       │ width_mm          │
                       │ is_active        │       │ diameter_mm       │
                       │ created_at       │       │ unit              │
                       └────────┬─────────┘       │ price (VNĐ INT)  │
                                │                 │ is_active         │
                                │ 1:N             │ created_at        │
                                ▼                 └───────────────────┘
                       ┌────────────────────┐
                       │ product_embeddings │
                       │────────────────────│
                       │ id            PK   │
                       │ family_id     FK   │
                       │ embedding  V(384)  │  ◄── HNSW Index (cosine)
                       │ angle_tag          │
                       │ sample_image_url   │
                       │ created_at         │
                       └────────────────────┘

                       ┌────────────────────┐      ┌──────────────┐
                       │     scan_logs      │      │    users     │
                       │────────────────────│      │──────────────│
                       │ id            PK   │      │ id       PK  │
                       │ scan_mode          │      │ email    UQ  │
                       │ latency_ms         │      │ role         │
                       │ detected_count     │      │ created_at   │
                       │ raw_predictions  J │      └──────────────┘
                       │ confirmed_items  J │
                       │ is_corrected       │
                       │ created_at         │
                       └────────────────────┘
                       (JSONB snapshot — no FK)
```

**Quan hệ:**
- `categories` 1 → N `product_families`
- `product_families` 1 → N `product_variants` (CASCADE delete)
- `product_families` 1 → N `product_embeddings` (CASCADE delete)
- `scan_logs` → snapshot JSONB (không FK, giữ dữ liệu tại thời điểm quét)

---

## 3. Strict API Contracts (JSON Schema)

> **Quy ước chung:**
> - AI Engine base URL: `http://localhost:8000` (dev) hoặc qua Cloudflare Tunnel
> - Mọi request đến AI Engine phải có header `X-AI-API-Key: <secret>`
> - Content-Type cho upload: `multipart/form-data`
> - Timeout phía client: **8000ms**

### 3.1 `POST /v1/scan/single` — Quét đơn đa góc

#### Request

```
POST /v1/scan/single
Content-Type: multipart/form-data
X-AI-API-Key: <secret>
```

| Field      | Type                   | Required | Constraints                              |
| ---------- | ---------------------- | -------- | ---------------------------------------- |
| `images`   | File[] (multipart)     | ✅       | 1–4 files, mỗi file ≤ 500KB, JPEG/PNG  |

#### Response 200 — Thành công (có kết quả trên ngưỡng)

```jsonc
{
    "success": true,
    "scan_mode": "single_multiview",
    "processing_time_ms": 245,
    "frames_accepted": 3,         // số ảnh đạt chuẩn nét (không bị loại)
    "frames_rejected": 1,         // số ảnh bị loại vì mờ
    "query_vector": [0.0123, -0.0456, ...],  // float[384] — averaged vector
    "results": [
        {
            "rank": 1,
            "family_id": "550e8400-e29b-41d4-a716-446655440000",
            "family_name": "Ốc lục giác chìm đầu",
            "category_name": "Ốc vít",
            "thumbnail_url": "https://xxx.supabase.co/storage/v1/...",
            "measure_type": "length_width",
            "similarity_score": 0.89,
            "variants": [
                {
                    "variant_id": "...",
                    "sku_code": "OLG-M6x20",
                    "variant_label": "M6x20",
                    "length_mm": 20.0,
                    "width_mm": 6.0,
                    "diameter_mm": null,
                    "unit": "cái",
                    "price": 2000
                },
                {
                    "variant_id": "...",
                    "sku_code": "OLG-M8x30",
                    "variant_label": "M8x30",
                    "length_mm": 30.0,
                    "width_mm": 8.0,
                    "diameter_mm": null,
                    "unit": "cái",
                    "price": 3500
                }
            ]
        },
        {
            "rank": 2,
            "family_id": "...",
            "family_name": "Ốc lục giác đầu tròn",
            "category_name": "Ốc vít",
            "thumbnail_url": "...",
            "measure_type": "length_width",
            "similarity_score": 0.78,
            "variants": [/* ... */]
        },
        {
            "rank": 3,
            "family_id": "...",
            "family_name": "Ốc bù-lông lục giác",
            "category_name": "Ốc vít",
            "thumbnail_url": "...",
            "measure_type": "length_width",
            "similarity_score": 0.74,
            "variants": [/* ... */]
        }
    ]
}
```

> **Lưu ý quan trọng:** Trường `query_vector` và `results[].variants` được phối hợp giữa AI Engine và Next.js:
> - **AI Engine** trả: `query_vector`, `processing_time_ms`, `frames_accepted`, `frames_rejected`
> - **Next.js** nhận vector → gọi `match_product_families()` RPC → JOIN `product_variants` → ghép thành response cuối cùng trả cho Client.

#### Response 200 — Dưới ngưỡng Similarity (không tìm thấy sản phẩm khớp)

```jsonc
{
    "success": true,
    "scan_mode": "single_multiview",
    "processing_time_ms": 230,
    "frames_accepted": 3,
    "frames_rejected": 0,
    "query_vector": [0.0123, -0.0456, ...],
    "results": [],                // ★ Mảng rỗng — tất cả scores < 0.72
    "message": "Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công"
}
```

> **Quy tắc Client:** Khi `results` rỗng, hiển thị thông báo `message` và nút "Tìm thủ công" dẫn đến `/catalog`.

#### Response 400 — Tất cả ảnh đều mờ

```jsonc
{
    "success": false,
    "error": {
        "code": "ALL_FRAMES_BLURRY",
        "message": "Tất cả ảnh gửi lên đều bị mờ. Vui lòng giữ máy cách linh kiện 15–20cm và chụp lại.",
        "details": {
            "frames_total": 3,
            "blur_scores": [45.2, 62.1, 88.3],
            "blur_threshold": 100.0
        }
    }
}
```

#### Response 422 — Lỗi validation đầu vào

```jsonc
{
    "success": false,
    "error": {
        "code": "VALIDATION_ERROR",
        "message": "Dữ liệu không hợp lệ.",
        "details": {
            "field": "images",
            "reason": "Cần ít nhất 1 và tối đa 4 ảnh. Định dạng: JPEG hoặc PNG. Kích thước tối đa: 500KB/ảnh."
        }
    }
}
```

---

### 3.2 `POST /v1/scan/multi` — Quét nhiều món trên bàn

#### Request

```
POST /v1/scan/multi
Content-Type: multipart/form-data
X-AI-API-Key: <secret>
```

| Field          | Type               | Required | Constraints                |
| -------------- | ------------------ | -------- | -------------------------- |
| `image`        | File (multipart)   | ✅       | 1 file, ≤ 500KB, JPEG/PNG |
| `use_aruco`    | String ("true"/"false") | ❌  | Default: "true"            |

#### Response 200 — Thành công

```jsonc
{
    "success": true,
    "scan_mode": "multi_table",
    "processing_time_ms": 820,
    "aruco_detected": true,
    "aruco_markers_found": 4,
    "pixel_per_mm": 3.42,          // tỉ lệ pixel/mm sau Homography
    "detected_objects": [
        {
            "object_index": 0,
            "bbox": {              // Oriented Bounding Box (OBB) trên ảnh đã warp
                "cx": 320,         // center x (px)
                "cy": 240,         // center y (px)
                "width": 85,       // px
                "height": 42,      // px
                "angle": 15.3      // degrees
            },
            "measured_length_mm": 30.2,
            "measured_width_mm": 8.1,
            "embedding": [0.0123, -0.0456, ...],  // float[384]
            "detection_confidence": 0.92
        },
        {
            "object_index": 1,
            "bbox": { "cx": 580, "cy": 180, "width": 60, "height": 60, "angle": 0 },
            "measured_length_mm": null,
            "measured_width_mm": null,
            "embedding": [0.0789, 0.0234, ...],
            "detection_confidence": 0.88
        }
    ],
    "annotated_image_base64": "/9j/4AAQ..."  // JPEG base64 — ảnh bàn có vẽ bbox + số thứ tự
}
```

> **Next.js xử lý tiếp:** Mỗi `embedding` → gọi `match_product_families()` → gọi `match_variant_by_dimensions()` với `measured_*_mm` → gom nhóm trùng `family_id` → trả POS items cho Client.

#### Response 422 — Thiếu góc ArUco

```jsonc
{
    "success": false,
    "error": {
        "code": "ARUCO_INSUFFICIENT",
        "message": "Chỉ phát hiện được 2/4 mã ArUco. Vui lòng đặt tấm lót phẳng và đảm bảo cả 4 góc nằm trong khung hình.",
        "details": {
            "markers_required": 4,
            "markers_found": 2,
            "markers_detected_ids": [0, 2]
        }
    }
}
```

#### Response 400 — Ảnh mờ

```jsonc
{
    "success": false,
    "error": {
        "code": "IMAGE_BLURRY",
        "message": "Ảnh mặt bàn bị mờ. Vui lòng giữ máy ổn định và chụp lại.",
        "details": {
            "blur_score": 67.4,
            "blur_threshold": 100.0
        }
    }
}
```

#### Response 200 — Không phát hiện vật thể nào

```jsonc
{
    "success": true,
    "scan_mode": "multi_table",
    "processing_time_ms": 450,
    "aruco_detected": true,
    "aruco_markers_found": 4,
    "pixel_per_mm": 3.42,
    "detected_objects": [],        // ★ Mảng rỗng
    "annotated_image_base64": "...",
    "message": "Không phát hiện linh kiện nào trên bàn. Hãy đặt linh kiện tách rời nhau trên tấm lót."
}
```

---

### 3.3 `POST /v1/onboarding/embed` — Nạp mẫu AI (Sinh vector)

#### Request

```
POST /v1/onboarding/embed
Content-Type: multipart/form-data
X-AI-API-Key: <secret>
```

| Field          | Type               | Required | Constraints                                              |
| -------------- | ------------------ | -------- | -------------------------------------------------------- |
| `images`       | File[] (multipart) | ✅       | 3–5 files, mỗi file ≤ 500KB, JPEG/PNG                  |
| `angle_tags`   | String[] (form)    | ✅       | 3–5 strings, mỗi giá trị ∈ {top, side, angled_45, closeup, other} |

> `angle_tags[i]` tương ứng với `images[i]`.

#### Response 200 — Thành công

```jsonc
{
    "success": true,
    "processing_time_ms": 1250,
    "embeddings": [
        {
            "index": 0,
            "angle_tag": "top",
            "vector": [0.0123, -0.0456, ...],  // float[384]
            "blur_score": 156.7,
            "is_sharp": true
        },
        {
            "index": 1,
            "angle_tag": "side",
            "vector": [0.0789, 0.0234, ...],
            "blur_score": 203.1,
            "is_sharp": true
        },
        {
            "index": 2,
            "angle_tag": "angled_45",
            "vector": null,                    // ★ null vì ảnh mờ
            "blur_score": 45.3,
            "is_sharp": false
        }
    ],
    "accepted_count": 2,
    "rejected_count": 1,
    "message": "1 ảnh bị mờ đã bị loại. Khuyến nghị chụp lại góc 'angled_45'."
}
```

> **Next.js xử lý tiếp:** Lọc các embedding có `is_sharp = true` → upload ảnh lên Supabase Storage → INSERT vào `product_embeddings` với `family_id`, `embedding`, `angle_tag`, `sample_image_url`.

#### Response 400 — Tất cả ảnh đều mờ

```jsonc
{
    "success": false,
    "error": {
        "code": "ALL_FRAMES_BLURRY",
        "message": "Tất cả ảnh mẫu đều bị mờ. Vui lòng chụp lại với ánh sáng đủ và giữ máy ổn định.",
        "details": {
            "frames_total": 4,
            "blur_scores": [45.2, 62.1, 88.3, 72.0],
            "blur_threshold": 100.0
        }
    }
}
```

#### Response 422 — Lỗi validation

```jsonc
{
    "success": false,
    "error": {
        "code": "VALIDATION_ERROR",
        "message": "Dữ liệu không hợp lệ.",
        "details": {
            "field": "images",
            "reason": "Cần 3–5 ảnh mẫu và số lượng angle_tags phải khớp số lượng ảnh."
        }
    }
}
```

---

### 3.4 Bảng tổng hợp Status Codes

| Endpoint               | 200 Success        | 200 Below Threshold          | 400 Blurry          | 422 Validation       |
| ---------------------- | ------------------ | ---------------------------- | -------------------- | -------------------- |
| `/v1/scan/single`      | Top 1-3 results    | `results: []` + message     | ALL_FRAMES_BLURRY    | VALIDATION_ERROR     |
| `/v1/scan/multi`       | detected_objects[] | `detected_objects: []` + msg | IMAGE_BLURRY         | ARUCO_INSUFFICIENT   |
| `/v1/onboarding/embed` | embeddings[]       | Partial (some null vectors)  | ALL_FRAMES_BLURRY    | VALIDATION_ERROR     |

### 3.5 AI Engine Internal Response (trước khi Next.js enrich)

> **Quan trọng:** Do ranh giới DB đã khóa cứng (AI Engine KHÔNG truy cập DB), AI Engine chỉ trả **vector** và **metadata xử lý ảnh**. Next.js chịu trách nhiệm:
> 1. Nhận vector từ AI Engine
> 2. Gọi Supabase RPC `match_product_families()` với vector
> 3. JOIN `product_variants` để lấy thông tin giá
> 4. Ghép thành response cuối cùng trả cho Client

**AI Engine trả cho `/v1/scan/single`:**

```jsonc
{
    "success": true,
    "processing_time_ms": 245,
    "frames_accepted": 3,
    "frames_rejected": 1,
    "query_vector": [0.0123, -0.0456, ...]  // float[384] — averaged
}
```

**AI Engine trả cho `/v1/scan/multi`:**

```jsonc
{
    "success": true,
    "processing_time_ms": 820,
    "aruco_detected": true,
    "aruco_markers_found": 4,
    "pixel_per_mm": 3.42,
    "detected_objects": [
        {
            "object_index": 0,
            "bbox": { "cx": 320, "cy": 240, "width": 85, "height": 42, "angle": 15.3 },
            "measured_length_mm": 30.2,
            "measured_width_mm": 8.1,
            "embedding": [0.0123, -0.0456, ...],
            "detection_confidence": 0.92
        }
    ],
    "annotated_image_base64": "..."
}
```

**AI Engine trả cho `/v1/onboarding/embed`:**

```jsonc
{
    "success": true,
    "processing_time_ms": 1250,
    "embeddings": [
        { "index": 0, "angle_tag": "top", "vector": [...], "blur_score": 156.7, "is_sharp": true }
    ],
    "accepted_count": 2,
    "rejected_count": 1
}
```

---

## 4. Core Business & AI Pipeline Rules

### 4.1 Hằng số cấu hình (Configuration Constants)

#### Client-side (Next.js — `src/lib/constants.ts`)

```typescript
// ── Image Processing ──
export const IMAGE_MAX_DIMENSION_PX = 800;        // Cạnh dài tối đa sau resize
export const IMAGE_JPEG_QUALITY = 0.80;            // 80% JPEG quality
export const IMAGE_MAX_SIZE_BYTES = 500_000;       // 500KB max per image

// ── Scan Modes ──
export const SINGLE_SCAN_MIN_FRAMES = 1;
export const SINGLE_SCAN_MAX_FRAMES = 4;
export const ONBOARDING_MIN_FRAMES = 3;
export const ONBOARDING_MAX_FRAMES = 5;

// ── Network ──
export const AI_REQUEST_TIMEOUT_MS = 8_000;        // 8 giây timeout
export const AI_OFFLINE_MESSAGE = "Máy chủ AI đang ngoại tuyến — Chuyển sang tra cứu danh mục";

// ── Similarity ──
export const SIMILARITY_THRESHOLD_DEFAULT = 0.72;  // Ngưỡng cosine similarity
export const NO_MATCH_MESSAGE = "Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công";

// ── POS ──
export const POS_MAX_QUANTITY_PER_ITEM = 999;
export const CURRENCY = "VNĐ";
```

#### Server-side AI Engine (Python — `app/config.py`)

```python
# ── Image Preprocessing ──
BLUR_THRESHOLD_LAPLACIAN = 100.0       # Laplacian variance: < 100 = mờ
CLAHE_CLIP_LIMIT = 2.0                 # CLAHE clipLimit
CLAHE_TILE_GRID_SIZE = (8, 8)          # CLAHE tileGridSize

# ── DINOv2 ──
DINOV2_MODEL_PATH = "app/models/dinov2-vits14.onnx"
DINOV2_INPUT_SIZE = 518                # DINOv2-small canonical input size (px)
DINOV2_EMBEDDING_DIM = 384             # Output vector dimension

# ── YOLOv8-OBB ──
YOLO_MODEL_PATH = "app/models/yolov8-obb.onnx"
YOLO_CONFIDENCE_THRESHOLD = 0.5       # Min detection confidence
YOLO_NMS_IOU_THRESHOLD = 0.45         # Non-Max Suppression IoU threshold
YOLO_INPUT_SIZE = 640                  # YOLO input size (px)

# ── ArUco ──
ARUCO_DICTIONARY = "DICT_4X4_50"      # OpenCV ArUco dictionary
ARUCO_MARKER_SIZE_MM = 30.0           # Kích thước vật lý mỗi marker (mm)
ARUCO_A4_WIDTH_MM = 210.0             # A4 chiều rộng
ARUCO_A4_HEIGHT_MM = 297.0            # A4 chiều dài
ARUCO_MIN_MARKERS_REQUIRED = 4        # Phải detect đủ 4 góc

# ── API Security ──
CORS_ALLOWED_ORIGINS = ["https://scanproduct.vercel.app", "http://localhost:3000"]
# AI_API_KEY loaded from environment variable
```

### 4.2 AI Pipeline — Quy trình xử lý chi tiết

#### Pipeline A: `scan_single` (Quét đơn đa góc)

```
Input: 1–4 ảnh JPEG (đã resize ≤800px bởi Client)

BƯỚC 1 — Blur Check (mỗi ảnh):
    score = variance(cv2.Laplacian(gray, cv2.CV_64F))
    IF score < 100.0 → đánh dấu rejected, bỏ qua ảnh này
    IF tất cả ảnh rejected → trả lỗi 400 ALL_FRAMES_BLURRY

BƯỚC 2 — Preprocessing (mỗi ảnh đạt nét):
    1. Convert sang LAB color space
    2. Áp dụng CLAHE (clipLimit=2.0, grid=8x8) lên kênh L
    3. Convert lại RGB
    4. Resize về 518x518 (DINOv2 input)
    5. Normalize: mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]

BƯỚC 3 — Feature Extraction:
    vector_i = DINOv2_ONNX.run(preprocessed_image)  → float[384]

BƯỚC 4 — Multi-frame Voting (Mean Pooling):
    query_vector = mean(vector_1, vector_2, ..., vector_N)
    query_vector = L2_normalize(query_vector)

Output: query_vector float[384], processing_time_ms, frames stats
```

#### Pipeline B: `scan_multi` (Quét nhiều món trên bàn)

```
Input: 1 ảnh JPEG mặt bàn (đã resize ≤800px bởi Client)

BƯỚC 1 — Blur Check:
    score = variance(cv2.Laplacian(gray, cv2.CV_64F))
    IF score < 100.0 → trả lỗi 400 IMAGE_BLURRY

BƯỚC 2 — ArUco Detection (nếu use_aruco=true):
    markers = cv2.aruco.detectMarkers(image, DICT_4X4_50)
    IF len(markers) < 4 → trả lỗi 422 ARUCO_INSUFFICIENT
    Tính Homography matrix từ 4 góc marker
    warped_image = cv2.warpPerspective(image, H, (target_w, target_h))
    pixel_per_mm = target_w_px / A4_WIDTH_MM

BƯỚC 3 — Object Detection (YOLOv8-OBB):
    detections = YOLO_ONNX.run(warped_image)
    Filter: confidence ≥ 0.5, NMS IoU ≤ 0.45
    Mỗi detection → OBB (cx, cy, w, h, angle)

BƯỚC 4 — Mỗi detected object:
    4a. Crop object từ warped_image (theo OBB)
    4b. Tính kích thước thực:
        measured_length_mm = max(w, h) / pixel_per_mm
        measured_width_mm  = min(w, h) / pixel_per_mm
    4c. CLAHE preprocessing
    4d. DINOv2 extract → embedding float[384]

BƯỚC 5 — Annotate:
    Vẽ OBB + số thứ tự lên warped_image
    Encode → JPEG base64

Output: detected_objects[], annotated_image_base64, timing
```

#### Pipeline C: `onboard_embed` (Nạp mẫu AI)

```
Input: 3–5 ảnh JPEG + angle_tags[]

BƯỚC 1 — Mỗi ảnh: Blur Check (Laplacian ≥ 100.0)
    IF mờ → vector = null, is_sharp = false
    IF tất cả mờ → trả lỗi 400 ALL_FRAMES_BLURRY

BƯỚC 2 — Mỗi ảnh nét:
    CLAHE preprocessing → DINOv2 → vector float[384]

Output: embeddings[{vector, angle_tag, blur_score, is_sharp}]
```

### 4.3 Quy tắc nghiệp vụ (Business Rules)

| #  | Quy tắc                                                      | Chi tiết                                                                                                                      |
| -- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| B1 | **1 mức giá duy nhất**                                       | Mỗi `product_variant` chỉ có 1 trường `price` (VNĐ, INTEGER). Không phân biệt giá lẻ/thợ/vốn ở MVP.                        |
| B2 | **Nhận diện 2 tầng**                                         | Tầng 1: AI khớp `product_family` (hình dáng). Tầng 2: User chọn `product_variant` (kích thước/giá) hoặc hệ thống tự khớp bằng kích thước đo được. |
| B3 | **Ngưỡng Similarity mặc định 0.72**                          | Tất cả kết quả có `similarity_score < 0.72` sẽ bị ẩn khỏi kết quả trả về Client. Nếu tất cả < 0.72 → trả `results: []`.     |
| B4 | **Top-3 kết quả**                                            | Luôn trả tối đa 3 `product_families` gần nhất (trên ngưỡng) để user có thể sửa 1 chạm nếu Top-1 sai.                         |
| B5 | **POS là tạm (in-memory)**                                   | Giỏ POS lưu ở Zustand client-side. Không persist đơn hàng vào DB ở MVP. Bấm "Xong" → ghi `scan_logs` → reset giỏ.           |
| B6 | **scan_logs snapshot**                                        | Mỗi lần quét, dù user sửa hay không, đều ghi 1 dòng `scan_logs` gồm cả raw_predictions và confirmed_items.                   |
| B7 | **Zero-retraining onboarding**                                | Nạp sản phẩm mới = chụp 3–5 góc → sinh vector → INSERT vào `product_embeddings`. KHÔNG retrain model.                        |
| B8 | **Admin auth bắt buộc cho /admin/***                         | Mọi route `/admin/*` yêu cầu Supabase Auth session với `role = 'admin'`. Redirect về `/admin/login` nếu chưa đăng nhập.       |
| B9 | **Camera distance guide (PWA)**                               | Hiển thị text overlay "Giữ máy cách linh kiện 15–20cm" trên camera viewport ở chế độ Quét đơn.                                |
| B10| **ArUco mat guide (Quét bàn)**                                | Khung xanh xác nhận khi detect đủ 4 markers. Khung đỏ + text hướng dẫn khi < 4.                                              |

### 4.4 Quy trình nạp mẫu AI chuẩn (Onboarding SOP)

```
CHUẨN BỊ:
• Nền: Tấm vải/giấy nhám màu xanh dương đậm hoặc xám tối
• Ánh sáng: Tản đều (tránh đèn chiếu thẳng gây lóa kim loại)
• Khoảng cách: 15–20cm từ camera đến linh kiện

CHỤP 5 GÓC TIÊU CHUẨN:
1. top         — Mặt trên, camera vuông góc nhìn xuống
2. side        — Mặt hông, camera ngang
3. angled_45   — Nghiêng 45°, thấy cả mặt trên và hông
4. closeup     — Cận cảnh chi tiết đặc trưng (vân ren, răng cưa...)
5. other       — Góc bổ sung nếu linh kiện có hình dáng bất đối xứng

UI HIỂN THỊ:
• Stepper 4 bước: Thông tin → Chụp mẫu → Nhập biến thể/giá → Test quét
• Cảnh báo real-time nếu ảnh mờ (Laplacian < 100)
• Preview vector status: ✅ Đạt / ❌ Mờ — chụp lại
```

### 4.5 Xử lý Edge Cases

| #  | Edge Case                              | Xử lý                                                                                               |
| -- | -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| E1 | **Lóa sáng kim loại**                 | CLAHE normalize trước DINOv2. Hướng dẫn chụp trên nền tối, ánh sáng tản.                            |
| E2 | **iOS Safari không ép lens Macro**     | Hiển thị guide "Giữ máy 15–20cm". AI Engine tự crop/zoom vùng vật thể. Macro = P1 Capacitor.        |
| E3 | **Out-of-Distribution (vật thể lạ)**  | Ngưỡng 0.72. Dưới ngưỡng → "Không tìm thấy" + nút tra thủ công. KHÔNG BAO GIỜ trả kết quả sai.    |
| E4 | **Chồng lấp vật thể (Quét bàn)**     | Guide "Gạt tách rời từng món". Annotated image có bbox+số thứ tự để nhân viên kiểm tra bằng mắt.    |
| E5 | **Mất kết nối AI Engine**             | Timeout 8s → hiển thị "Máy chủ AI đang ngoại tuyến — Chuyển sang tra cứu danh mục". App KHÔNG treo. |
| E6 | **Ảnh mờ (< 100 Laplacian)**          | Reject ảnh, tiếp tục với ảnh nét còn lại. Nếu tất cả mờ → 400 error với hướng dẫn chụp lại.        |
| E7 | **Thiếu ArUco markers (< 4)**         | 422 error với số markers tìm thấy + hướng dẫn căn chỉnh lại.                                        |

---

## 5. MVP Scope Guardrails (Out of Scope)

### 5.1 Tính năng P1 — KHÔNG ĐƯỢC CODE ở Giai đoạn 1

> ⛔ **HARD BLOCK:** Bất kỳ code nào liên quan đến các tính năng dưới đây sẽ bị reject trong code review.

| #   | Tính năng bị cấm                        | Lý do hoãn                                                                       |
| --- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| ❌1 | **VietQR / Thanh toán tích hợp**         | Phức tạp pháp lý & tích hợp ngân hàng. MVP chỉ hiển thị tổng tiền, thanh toán ngoài quầy. |
| ❌2 | **Capacitor / Mobile App gốc**           | Yêu cầu build pipeline iOS/Android. MVP dùng PWA thuần qua browser.              |
| ❌3 | **Quản lý tồn kho**                     | Cần bảng `inventory`, logic trừ kho khi chốt đơn, cảnh báo hết hàng. Không thuộc bài toán cốt lõi MVP. |
| ❌4 | **Vision LLM Fallback**                  | Chi phí API cao. MVP chỉ dùng DINOv2 + ngưỡng similarity + tra thủ công.         |
| ❌5 | **Lưu lịch sử đơn hàng & Báo cáo doanh thu** | Cần bảng `orders`, `order_items`, dashboard phức tạp. MVP chỉ ghi `scan_logs`.   |
| ❌6 | **Phân quyền bảng giá nhiều cấp**       | 1 mức giá duy nhất ở MVP. Giá lẻ/thợ/vốn = P1.                                 |
| ❌7 | **Máy in hóa đơn nhiệt (BT/LAN)**      | Cần Capacitor plugin hoặc Web Bluetooth API phức tạp.                             |
| ❌8 | **Import/Export Excel/CSV hàng loạt**    | Admin nhập tay từng nhóm/biến thể ở MVP. Bulk import = P1.                       |
| ❌9 | **AI Onboarding Assistant (auto-suggest)** | Yêu cầu Vision LLM để đọc nhãn/bao bì. MVP: admin tự nhập tên, danh mục.       |
| ❌10| **Confusion Matrix / Model Quality Dashboard** | Analytics cơ bản (Top-1/Top-3 accuracy từ scan_logs) đủ cho MVP. Dashboard nâng cao = P1. |

### 5.2 Ranh giới MVP — Những gì ĐƯỢC CODE

| ✅  | Tính năng MVP                              | Route                |
| --- | ------------------------------------------ | -------------------- |
| ✅1 | Quét đơn đa góc (1–4 ảnh, Top-3 results)  | `/scan`              |
| ✅2 | Quét nhiều món trên bàn (ArUco + OBB)      | `/scan`              |
| ✅3 | POS tạm (giỏ in-memory, +/−, xóa, ghi chú)| `/pos`              |
| ✅4 | Sửa 1 chạm Top-2/Top-3 trên POS           | `/pos`               |
| ✅5 | Chọn nhanh biến thể kích thước (Variant Chips) | `/scan` Result Sheet |
| ✅6 | Tra cứu thủ công (search + danh mục)       | `/catalog`           |
| ✅7 | Đăng nhập Admin (Supabase Auth)            | `/admin/login`       |
| ✅8 | CRUD Product Families & Variants           | `/admin/products`    |
| ✅9 | Studio nạp mẫu AI (3–5 góc, sinh vector)  | `/admin/onboarding`  |
| ✅10| Analytics cơ bản (scan_logs statistics)    | `/admin/analytics`   |
| ✅11| Ghi scan_logs (raw + confirmed + corrected)| Tự động khi quét     |
| ✅12| PWA (manifest, service worker, QR access)  | Toàn app             |

### 5.3 Quy tắc kiểm soát phạm vi

1. **Mọi Pull Request phải ref SPEC.md:** PR description phải trích dẫn section/rule number trong SPEC.md mà PR implement.
2. **Không thêm bảng DB ngoài schema:** Chỉ 6 bảng đã định nghĩa ở Section 2. Cần bảng mới = cần sửa SPEC.md trước.
3. **Không thêm endpoint AI Engine:** Chỉ 3 endpoint đã định nghĩa ở Section 3. Cần endpoint mới = cần sửa SPEC.md trước.
4. **Không cài thư viện ngoài danh sách:** Frontend: Next.js, React, TypeScript, Tailwind CSS, Zustand, Serwist, Supabase JS. AI Engine: FastAPI, Uvicorn, OpenCV, ONNX Runtime, NumPy, python-multipart, Pydantic. Thêm thư viện = cần justify trong PR.
5. **Biến môi trường duy nhất để chuyển deploy:** `NEXT_PUBLIC_AI_API_URL` — đổi từ local tunnel sang cloud GPU. Không sửa code.

---

> **📋 Checklist trước khi bắt đầu code:**
> - [ ] Đọc hiểu toàn bộ SPEC.md
> - [ ] Setup Supabase project + chạy SQL migration (Section 2)
> - [ ] Setup Docker cho AI Engine với model ONNX placeholder
> - [ ] Tạo `.env.local` và `.env` với các biến cần thiết
> - [ ] Verify API contracts bằng mock data trước khi code UI

---

*Tài liệu này được tạo tự động từ PRD v1.0. Mọi thay đổi phải được approved bởi Principal Architect trước khi cập nhật.*
