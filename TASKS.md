# TASKS.md — MASTER EXECUTION ROADMAP & STATE LEDGER (`scanproduct`)

> **Trạng thái hiện tại:** `HOÀN THÀNH TOÀN BỘ MVP (Phase 1 → Phase 6 | 18 / 18 Tasks)`
> **Tiến độ tổng thể:** `18 / 18 Atomic Tasks` (100.0%)
> **Cập nhật lần cuối:** 2026-11-29 (Hoàn thành Task 6.2 — Full System Audit)
> **Last Stable Git Commit:** `27841ee (Task 6.1) → chore(phase-6.2): add thesis accuracy benchmark script and complete full system audit`

---

## QUY TẮC VẬN HÀNH BẮT BUỘC CHO ANTIGRAVITY (READ FIRST)

1. **Một Task / Một Lượt Chạy (Strict Atomic Execution):** Chỉ thực thi **DUY NHẤT 1 Task** được người dùng duyệt. Tuyệt đối không tự ý làm sang task kế tiếp.
2. **Tách biệt Plan → Act → Verify → Commit:**
   - **Plan:** Đọc `AGENTS.md`, `SPEC.md` và **chỉ đọc đúng file `SKILL.md` được chỉ định trong task** → liệt kê danh sách file sẽ tạo/sửa → chờ duyệt.
   - **Act:** Code đúng phạm vi Scope Lock, không tạo mock data giả kết quả AI, không nuốt lỗi bằng `catch {}` rỗng.
   - **Verify:** Chạy đúng lệnh kiểm chứng (`npm run build` / `pytest` / `curl`) đạt `Exit code 0`.
   - **Checkpoint:** Đánh dấu `[x]` vào task vừa xong, cập nhật dòng `Trạng thái hiện tại` + `Last Stable Git Commit` ở đầu file này, và commit Git đúng thông điệp quy định.
3. **Tiết kiệm Credits & Bảo vệ Context:** TUYỆT ĐỐI KHÔNG gọi `invoke_subagent` hay `/teamwork` cho các Atomic Task đơn lẻ.
4. **Lằn Ranh Đỏ Bất Biến (từ `AGENTS.md`):**
   - `services/ai-engine` là **Stateless 100%** (cấm `supabase-py`, cấm kết nối DB, cấm `SUPABASE_SERVICE_ROLE_KEY`).
   - Trình duyệt **KHÔNG** gọi trực tiếp `AI_ENGINE_URL` (100% đi qua Next.js API Routes kèm `X-AI-API-Key`).
   - Cố định **DINOv2-small ONNX (`VECTOR(384)`) + FastSAM-s ONNX + OpenCV ArUco/Contours/`minAreaRect`**. Cấm pre-trained `YOLOv8-OBB` (DOTA) hoặc `YOLOv11n` (COCO).
   - **Out of Scope MVP:** Cấm code VietQR, tồn kho, bọc Capacitor native, Vision LLM fallback.

---

## PHASE 1: MONOREPO FOUNDATION, DATABASE & SHARED CONTRACTS

- [x] **Task 1.1 — Khởi tạo Monorepo `apps/web` (Next.js PWA Shell), Khung Routes & `.gitignore` gốc**
  - **Context/Skill cần đọc:** `AGENTS.md`, `SPEC.md` (mục Folder Structure & Sitemap).
  - **Scope Lock (Tạo/Sửa):**
    - `.gitignore` (tại thư mục gốc `scanproduct/.gitignore`)
    - `apps/web/` (khởi tạo Next.js App Router, TypeScript strict, Tailwind CSS, `src/` directory, ESLint)
    - Khung trang placeholder sạch cho các route:
      - `apps/web/src/app/page.tsx` (redirect về `/scan`)
      - `apps/web/src/app/scan/page.tsx`
      - `apps/web/src/app/pos/page.tsx`
      - `apps/web/src/app/catalog/page.tsx`
      - `apps/web/src/app/admin/login/page.tsx`
      - `apps/web/src/app/admin/products/page.tsx`
      - `apps/web/src/app/admin/onboarding/page.tsx`
      - `apps/web/src/app/admin/analytics/page.tsx`
  - **Chi tiết kỹ thuật:**
    - Không ghi đè hay di chuyển `SPEC.md`, `AGENTS.md`, `TASKS.md`, `.agents/` ở thư mục gốc.
    - `.gitignore` gốc phải chặn triệt để: `node_modules/`, `.next/`, `out/`, `.env*` (nhưng giữ `!.env.example`), `__pycache__/`, `.venv/`, `venv/`, `*.pyc`, `*.onnx`, `*.pt`, `*.pth`, `services/ai-engine/weights/*` (giữ `!services/ai-engine/weights/.gitkeep`).
    - Cấu hình `apps/web/next.config.ts` sẵn sàng cho ảnh từ Supabase Storage (`remotePatterns`).
  - **Verify:**
    - `cd apps/web && npm run build` đạt `Exit code 0`, 0 lỗi TypeScript/ESLint, biên dịch đủ toàn bộ routes.
    - Khởi tạo Git nếu chưa có (`git init`).
  - **Git Checkpoint:** `git add . ; git commit -m "chore(phase-1.1): init monorepo web app, route skeletons and root gitignore"`

- [x] **Task 1.2 — Thiết kế Database Schema, Vector Index HNSW, RLS & RPC Functions (`supabase/schema.sql`)**
  - **Context/Skill cần đọc:** `.agents/skills/supabase-pgvector/SKILL.md`, `SPEC.md` (mục Database Schema).
  - **Scope Lock (Tạo/Sửa):**
    - `supabase/schema.sql`
    - `supabase/seed.sql` (dữ liệu danh mục gốc: Ốc vít, Bánh răng, Vòng bi, Phụ tùng điện, Khớp nối & phụ kiện)
  - **Chi tiết kỹ thuật:**
    - Bật extension `pgcrypto` và `vector` (`CREATE EXTENSION IF NOT EXISTS vector;`).
    - Đủ 6 bảng chuẩn hóa:
      1. `users` (`id UUID PK` tham chiếu `auth.users`, `email UNIQUE`, `role TEXT CHECK (role IN ('admin', 'staff'))`, `created_at`) + Trigger tự đồng bộ từ `auth.users`.
      2. `categories` (`id`, `name`, `slug UNIQUE`, `display_order`, `created_at`).
      3. `product_families` (`id`, `category_id FK`, `name`, `description`, `thumbnail_url`, `measure_type CHECK IN ('length_width','diameter','teeth_count','none')`, `is_active`, `created_at`).
      4. `product_variants` (`id`, `family_id FK`, `sku_code UNIQUE`, `variant_label`, `length_mm FLOAT`, `width_mm FLOAT`, `diameter_mm FLOAT`, `unit`, `price INTEGER CHECK (price >= 0)`, `is_active`, `created_at`).
      5. `product_embeddings` (`id`, `family_id FK ON DELETE CASCADE`, `embedding VECTOR(384) NOT NULL`, `angle_tag CHECK IN ('top','side','angled_45','closeup','other')`, `sample_image_url`, `created_at`) + Index `HNSW (embedding vector_cosine_ops)`.
      6. `scan_logs` (`id`, `scan_mode CHECK IN ('single_multiview','multi_table')`, `latency_ms INT`, `detected_count INT`, `raw_predictions JSONB`, `confirmed_items JSONB`, `is_corrected BOOLEAN DEFAULT FALSE`, `created_at`).
    - Viết 2 PostgreSQL RPC Functions:
      - `match_product_families(query_embedding VECTOR(384), match_threshold FLOAT DEFAULT 0.72, match_count INT DEFAULT 10)`: trả về `family_id`, `max_similarity`, `matched_angles_count` (gom điểm Cosine Similarity `1 - (embedding <=> query_embedding)` theo `family_id` và chỉ lấy `product_families.is_active = TRUE`).
      - `match_variant_by_dimensions(p_family_id UUID, p_length_mm FLOAT, p_width_mm FLOAT)`: xếp hạng biến thể active trong `family_id` có sai số kích thước gần nhất (tính theo chuẩn đối xứng `max/min` để không lệ thuộc hướng xoay ngang/dọc của vật thể).
    - Bật RLS cho cả 6 bảng: công khai `SELECT` trên `categories`, `product_families` (active), `product_variants` (active); khóa toàn bộ `INSERT/UPDATE/DELETE` và bảng `product_embeddings`/`scan_logs`/`users` chỉ cho role `admin` hoặc `service_role`.
    - Khai báo bucket Storage `product-images` (public read, admin write) ở phần comment hướng dẫn đầu file.
  - **Verify:** Kiểm tra cú pháp SQL sạch, không dùng kiểu `VECTOR(768)` hay hàm deprecated; người dùng chạy thử trên Supabase SQL Editor đạt `Success`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-1.2): add supabase pgvector schema, hnsw index, rls and matching rpcs"`

- [x] **Task 1.3 — Bộ 3 Supabase Clients (`@supabase/ssr`), Shared TypeScript Contracts & `.env.example`**
  - **Context/Skill cần đọc:** `.agents/skills/supabase-pgvector/SKILL.md`, `SPEC.md` (mục Strict API Contracts).
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/package.json` (cài `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `lucide-react`, `clsx`, `tailwind-merge`)
    - `apps/web/src/lib/supabase/client.ts` (Browser Client)
    - `apps/web/src/lib/supabase/server.ts` (Server Client tương thích Next.js 15 `await cookies()`)
    - `apps/web/src/lib/supabase/admin.ts` (Service Role Client — `persistSession: false`, chỉ dùng server-side)
    - `apps/web/src/types/database.ts` (TypeScript types khớp 100% 6 bảng SQL + kết quả 2 RPC)
    - `apps/web/src/types/ai.ts` (Single Source of Truth cho JSON Contract giữa FastAPI ↔ Next.js ↔ Client, bao gồm mã lỗi `BLURRY_IMAGE`, `ARUCO_NOT_FOUND`, `AI_OFFLINE`, `PAYLOAD_TOO_LARGE`)
    - `apps/web/src/lib/constants.ts` (khóa các hằng số: `MAX_IMAGE_EDGE_PX = 800`, `JPEG_QUALITY = 0.8`, `MAX_UPLOAD_BYTES = 4 * 1024 * 1024`, `AI_PROXY_TIMEOUT_MS = 8000`, `DEFAULT_SIMILARITY_THRESHOLD = 0.72`)
    - `apps/web/.env.example` và `.env.example` tại root (khai báo đủ `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `AI_ENGINE_URL`, `AI_ENGINE_API_KEY`, `SIMILARITY_THRESHOLD`).
  - **Verify:**
    - `cd apps/web && npm run build` đạt `Exit code 0`.
    - (Sau khi user điền `.env.local`) chạy 1 script ping test xác nhận kết nối tới Supabase thật rồi xóa script tạm.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-1.3): setup supabase ssr clients, shared ai/db types and env templates"`

---

## PHASE 2: STATELESS AI INFERENCE SERVICE (`services/ai-engine`)

- [x] **Task 2.1 — Khung FastAPI Stateless, Pydantic Schemas, `X-AI-API-Key` Auth & Dockerfile**
  - **Context/Skill cần đọc:** `.agents/skills/cv-aruco-pipeline/SKILL.md`, `SPEC.md` (mục AI Engine Contracts).
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/requirements.txt` (`fastapi`, `uvicorn[standard]`, `python-multipart`, `pydantic`, `pydantic-settings`, `opencv-python-headless`, `numpy`, `onnxruntime`, `pillow`, `pytest`, `httpx`)
    - `services/ai-engine/app/config.py` (đọc `AI_ENGINE_API_KEY`, `LAPLACIAN_BLUR_THRESHOLD`, `DINOV2_MODEL_PATH`, `FASTSAM_MODEL_PATH`, `ENABLE_CLAHE`, `ARUCO_DICT_NAME`)
    - `services/ai-engine/app/schemas.py` (Pydantic v2 models đồng bộ 100% với `apps/web/src/types/ai.ts`)
    - `services/ai-engine/app/security.py` (Dependency kiểm tra header `X-AI-API-Key` bằng `secrets.compare_digest`)
    - `services/ai-engine/app/main.py` (FastAPI `lifespan` hook + `GET /health` trả `{ status, models_loaded, embedding_dim: 384, version }` + Global exception handler trả JSON chuẩn)
    - `services/ai-engine/Dockerfile` (Python 3.11-slim + thư viện hệ thống tối thiểu cho OpenCV `libgl1`, `libglib2.0-0`)
    - `services/ai-engine/.env.example`, `services/ai-engine/weights/.gitkeep`
    - `services/ai-engine/tests/test_health.py`
  - **Chi tiết kỹ thuật:**
    - Tuyệt đối KHÔNG import hay cài bất kỳ SDK database nào (`supabase`, `psycopg2`, `sqlalchemy`).
  - **Verify:** `pytest services/ai-engine/tests/test_health.py` pass 100% (test cả `/health` 200 OK và chặn 401 khi thiếu/sai `X-AI-API-Key`).
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-2.1): scaffold stateless fastapi ai-engine with auth, schemas and dockerfile"`

- [x] **Task 2.2 — Singleton ONNX Runtime (`DINOv2-small` 384-dim + `FastSAM-s`), Tiền xử lý CLAHE & Lọc mờ Laplacian**
  - **Context/Skill cần đọc:** `.agents/skills/cv-aruco-pipeline/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/scripts/export_models.py` (script chạy 1 lần ở máy dev để tải/xuất `dinov2_vits14.onnx` (input `224x224`, output L2-normalized `384-dim`) và `fastsam_s.onnx` vào `services/ai-engine/weights/` kèm kiểm tra checksum/shape)
    - `services/ai-engine/app/vision/preprocess.py` (decode ảnh từ bytes, kiểm tra độ nét Laplacian variance, cân bằng sáng cục bộ CLAHE trong không gian màu LAB chống lóa bề mặt inox/thép mạ, chuẩn hóa ImageNet mean/std cho DINOv2)
    - `services/ai-engine/app/vision/embedder.py` (Class `DinoV2Embedder` dùng `onnxruntime.InferenceSession`, hỗ trợ tự chọn `CUDAExecutionProvider` nếu có GPU hoặc fallback `CPUExecutionProvider`, bắt buộc chuẩn hóa L2 vector đầu ra sao cho `||v||_2 = 1.0`, kiểm tra `len(v) == 384`)
    - `services/ai-engine/app/vision/segmenter.py` (Class `FastSamSegmenter` tách vật thể trung tâm class-agnostic cho ảnh chụp cầm tay nền phức tạp; có fallback thông minh về center-crop với padding 10% nếu mask không tách rõ hoặc model chưa bật)
    - `services/ai-engine/app/vision/registry.py` (Singleton container nạp model 1 lần duy nhất trong FastAPI `lifespan`)
    - `services/ai-engine/tests/test_vision_core.py`
  - **Verify:** `pytest services/ai-engine/tests/test_vision_core.py` pass 100% (xác nhận Laplacian phát hiện ảnh mờ vs ảnh nét, CLAHE không làm vỡ kênh màu, output embedder đúng shape `(384,)` và chuẩn L2 `~1.0`).
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-2.2): add onnx dinov2-384 embedder, fastsam segmenter, clahe and laplacian check"`

- [x] **Task 2.3 — API Quét đơn đa góc (`POST /ai/v1/embed-single`) & Nạp mẫu (`POST /ai/v1/extract-sample`)**
  - **Context/Skill cần đọc:** `.agents/skills/cv-aruco-pipeline/SKILL.md`, `SPEC.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/app/routers/single.py`
    - `services/ai-engine/app/routers/onboarding.py`
    - `services/ai-engine/app/main.py` (đăng ký routers + bảo vệ bằng `X-AI-API-Key`)
    - `services/ai-engine/tests/test_single_onboarding.py`
  - **Chi tiết kỹ thuật:**
    - `POST /ai/v1/embed-single`: nhận `1..4` ảnh `multipart/form-data`. Với từng ảnh: tính `blur_score` (Laplacian), tự loại bỏ ảnh dưới ngưỡng mờ; nếu **tất cả** ảnh đều mờ trả HTTP `400` với `error_code: "BLURRY_IMAGE"`. Với các ảnh đạt nét: áp dụng CLAHE → `FastSAM-s` tách vật thể trung tâm → `DINOv2-small` sinh vector 384-dim → trả về mảng `frames: [{ index, blur_score, accepted, embedding }]` + `mean_embedding` (L2-normalized) + `latency_ms`.
    - `POST /ai/v1/extract-sample`: nhận 1 ảnh mẫu Admin + `angle_tag` → kiểm tra mờ & độ lóa (tỉ lệ pixel cháy trắng `> 250`) → trả cảnh báo `quality_warnings` nếu mờ/lóa + vector 384-dim + ảnh crop preview (base64 JPEG nhẹ) để Admin kiểm tra trực quan.
  - **Verify:** `pytest services/ai-engine/tests/test_single_onboarding.py` pass 100%; đồng bộ kiểm tra schema khớp `apps/web/src/types/ai.ts`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-2.3): implement single multiview embedding and admin sample extraction endpoints"`

- [x] **Task 2.4 — Pipeline Quét bàn ArUco Homography, Đo kích thước mm & `POST /ai/v1/analyze-table`**
  - **Context/Skill cần đọc:** `.agents/skills/cv-aruco-pipeline/SKILL.md`, `SPEC.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/app/vision/table_pipeline.py`
    - `services/ai-engine/app/routers/table.py`
    - `services/ai-engine/scripts/generate_aruco_mat.py` (tạo file ảnh PNG/PDF khổ A4 chuẩn 300 DPI với 4 mã `DICT_4X4_50` ID `0, 1, 2, 3` ở 4 góc + vùng quét nền nhám hướng dẫn in ra dùng thật tại quầy/đồ án)
    - `services/ai-engine/tests/test_table_pipeline.py` (tạo ảnh bàn tổng hợp có 4 mã ArUco + 3 hình cơ khí biết trước kích thước mm để kiểm chứng sai số đo `< ±1.5mm`)
  - **Chi tiết kỹ thuật:**
    - Quy trình cố định:
      1. Kiểm tra độ mờ Laplacian (nếu mờ → HTTP `400` `BLURRY_IMAGE`).
      2. Phát hiện 4 mã `cv2.aruco.DICT_4X4_50` (IDs `0,1,2,3`). Nếu bật `use_aruco=true` mà không tìm đủ 4 góc → trả HTTP `422` với `error_code: "ARUCO_NOT_FOUND"` và danh sách `detected_marker_ids`.
      3. Tính `cv2.getPerspectiveTransform` + `cv2.warpPerspective` duỗi phẳng mặt bàn về kích thước chuẩn tỉ lệ `210 x 297 mm` (ví dụ `1050 x 1485 px` → chính xác `5 px/mm`).
      4. Cắt bỏ vùng viền 4 mã ArUco (ROI nội bộ), áp dụng CLAHE → Adaptive Threshold / Otsu kết hợp morphological closing → `cv2.findContours` lọc bỏ nhiễu nhỏ (`< 3mm`) và khung quá lớn.
      5. Với mỗi contour vật thể: dùng `cv2.minAreaRect` quy đổi chính xác `length_mm = max(w, h) / px_per_mm` và `width_mm = min(w, h) / px_per_mm`; cắt crop có padding 12% → chạy `DINOv2-small` lấy vector 384-dim.
      6. Trả về danh sách `detections: [{ det_id, bbox_norm, rotated_box_norm, length_mm, width_mm, embedding }]` + `warped_image_base64` (ảnh mặt bàn phẳng đã nén JPEG để Frontend hiển thị trên Visual Verification Strip vẽ số thứ tự `#1, #2...`).
  - **Verify:**
    - `pytest services/ai-engine/tests/test_table_pipeline.py` pass 100% (xác nhận sai số đo kích thước mm nằm trong ngưỡng chuẩn).
    - Chạy thử `generate_aruco_mat.py` xuất thành công file thảm A4 mẫu.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-2.4): implement aruco homography mm-measurement pipeline and multi-item table endpoint"`

---

## PHASE 3: NEXT.JS API PROXY GATEWAY & ADMIN CRUD APIS

- [x] **Task 3.1 — Xây dựng AI Proxy Gateway Core (`ai/proxy.ts`) & `POST /api/admin/onboarding/embed`**
  - **Context/Skill cần đọc:** `.agents/skills/ai-proxy-gateway/SKILL.md`, `.agents/skills/supabase-pgvector/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/lib/ai/proxy.ts` (hàm dùng chung gọi `AI_ENGINE_URL` kèm header `X-AI-API-Key`, bắt buộc `AbortController` timeout `8000ms`, kiểm tra tổng kích thước `FormData` `< 4MB` trước khi gửi, chuẩn hóa mọi lỗi mạng/timeout/5xx thành HTTP `503` `{ error_code: "AI_OFFLINE" }`)
    - `apps/web/src/lib/auth/admin-guard.ts` (helper xác thực session Admin qua Supabase Server Client + kiểm tra `users.role === 'admin'`, trả `401/403` nếu không hợp lệ)
    - `apps/web/src/app/api/health/ai/route.ts` (kiểm tra nhanh AI Engine online/offline cho UI hiển thị badge trạng thái)
    - `apps/web/src/app/api/admin/onboarding/embed/route.ts` (nhận ảnh mẫu từ Admin → gọi `POST /ai/v1/extract-sample` → upload ảnh gốc lên Supabase Storage `product-images` → trả về `embedding`, `sample_image_url`, `quality_warnings` hoặc lưu thẳng vào `product_embeddings` nếu có `family_id`)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`; xác nhận `AI_ENGINE_API_KEY` và `SUPABASE_SERVICE_ROLE_KEY` không có tiền tố `NEXT_PUBLIC_`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-3.1): build secure ai proxy client with 8s timeout and admin onboarding embed route"`

- [x] **Task 3.2 — Bộ CRUD APIs Quản trị Danh mục, Nhóm sản phẩm, Biến thể & Vector mẫu**
  - **Context/Skill cần đọc:** `.agents/skills/supabase-pgvector/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/app/api/catalog/route.ts` (Public `GET`: tìm kiếm theo tên/SKU, lọc `category_id`, trả về `product_families` active kèm dải giá min/max và danh sách `product_variants` active)
    - `apps/web/src/app/api/admin/categories/route.ts` (`GET`, `POST`)
    - `apps/web/src/app/api/admin/families/route.ts` (`GET` kèm số lượng variants & số lượng embeddings, `POST`)
    - `apps/web/src/app/api/admin/families/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)
    - `apps/web/src/app/api/admin/variants/route.ts` (`POST` hỗ trợ tạo hàng loạt bulk variants)
    - `apps/web/src/app/api/admin/variants/[id]/route.ts` (`PATCH` hỗ trợ Inline Edit giá/kích thước, `DELETE`)
    - `apps/web/src/app/api/admin/embeddings/[id]/route.ts` (`DELETE` xóa vector mẫu lỗi)
    - `apps/web/src/app/api/admin/analytics/route.ts` (`GET` tổng hợp Top-1/Top-3 accuracy, latency trung bình, danh sách nhóm hay bị sửa nhất, hỗ trợ `?format=csv` để xuất báo cáo Đồ án)
  - **Chi tiết kỹ thuật:**
    - Toàn bộ `/api/admin/*` phải đi qua `requireAdmin()` và validate payload bằng `zod`.
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-3.2): add public catalog api and admin crud/analytics endpoints with zod validation"`

- [x] **Task 3.3 — Core Scan APIs: `/api/scan/single`, `/api/scan/multi` & `/api/scan/logs/[id]`**
  - **Context/Skill cần đọc:** `.agents/skills/ai-proxy-gateway/SKILL.md`, `.agents/skills/supabase-pgvector/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/lib/ai/voting.ts` (thuật toán **Multi-frame Voting** thuần TypeScript: gộp điểm Cosine Similarity từ 1–4 góc chụp + thưởng nhẹ khi nhiều góc cùng bầu chọn 1 `family_id`, sắp xếp lấy Top 3 và đánh dấu `below_threshold: true` nếu điểm Top 1 `< 0.72`)
    - `apps/web/src/lib/ai/pos-grouper.ts` (thuật toán gom nhóm kết quả quét bàn thành các dòng POS: gộp các món trùng `variant_id`, đính kèm danh sách `det_ids` để đối chiếu số thứ tự trên ảnh mặt bàn và gắn sẵn `alternatives` Top 2/Top 3 cho tính năng Sửa 1 chạm)
    - `apps/web/src/app/api/scan/single/route.ts` (nhận 1–4 ảnh → gọi `/ai/v1/embed-single` → gọi RPC `match_product_families` cho từng frame → Multi-frame Voting → fetch đầy đủ `product_variants` của Top 3 → ghi `scan_logs` không làm chậm response → trả JSON kèm `scan_log_id`)
    - `apps/web/src/app/api/scan/multi/route.ts` (nhận ảnh mặt bàn + cờ `use_aruco` → gọi `/ai/v1/analyze-table` → song song hóa `Promise.all` gọi `match_product_families` + `match_variant_by_dimensions` cho từng vật thể → gom nhóm POS → ghi `scan_logs` → trả JSON gồm `warped_image_base64`, `detections`, `pos_items`, `scan_log_id`)
    - `apps/web/src/app/api/scan/logs/[id]/route.ts` (`PATCH`: khi người dùng chọn chốt biến thể hoặc sửa sang Top 2/Top 3 trên `/scan` hoặc `/pos`, cập nhật `confirmed_items` và `is_corrected` vào `scan_logs` để lấy số liệu đo độ chính xác thực tế cho Đồ án)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`; kiểm tra type safety 100% (0 `any`).
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-3.3): implement single multiview voting, multi-table pos grouping and scan log feedback apis"`

---

## PHASE 4: PWA CORE — CAMERA AI, POS & CATALOG

- [x] **Task 4.1 — Design System (Industrial Mobile-First), Zustand POS Store, Canvas Compressor & Serwist PWA**
  - **Context/Skill cần đọc:** `.agents/skills/pwa-camera-pos/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/package.json` (cài `zustand`, `@serwist/next`, `serwist`)
    - `apps/web/src/store/pos-store.ts` (Zustand store với `persist` trong `sessionStorage`: danh sách dòng POS, `warpedTableImage`, `tableDetections`, `activeScanLogId`, hàm `addItem`, `updateQuantity`, `switchVariant`, `switchToAlternative` (Top 2/Top 3), `removeItem`, `setDiscount`, `setNote`, `clearCart`, selector `subtotal` & `grandTotal`)
    - `apps/web/src/lib/media/compress-image.ts` (nén ảnh phía Client bằng HTML5 Canvas về cạnh dài tối đa `800px`, JPEG `0.8`, xuất `Blob`/`File` kèm đo kích thước KB và hàm tính nhanh cảnh báo tối/mờ sơ bộ nếu cần)
    - `apps/web/src/components/layout/AppShell.tsx` (Top Bar cố định tối giản + Bottom Navigation cho Mobile: `/scan`, `/pos` kèm badge số lượng món, `/catalog` — chạm mượt tối thiểu `44px` vùng bấm)
    - `apps/web/public/manifest.json`, `apps/web/src/app/sw.ts`, `apps/web/next.config.ts` (cấu hình Serwist PWA + app icons)
    - `apps/web/src/app/layout.tsx`, `apps/web/src/app/globals.css` (bảng màu độ tương phản cao dễ đọc dưới ánh đèn xưởng cơ khí, định dạng tiền tệ VNĐ `vi-VN`)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0` (xác nhận Service Worker biên dịch không lỗi).
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-4.1): setup pwa manifest, zustand pos store, canvas image compressor and mobile app shell"`

- [x] **Task 4.2 — Màn hình `/scan` (Quét đơn đa góc + Quét bàn ArUco + Result Bottom Sheet)**
  - **Context/Skill cần đọc:** `.agents/skills/pwa-camera-pos/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/components/scan/CameraViewport.tsx` (`getUserMedia` ưu tiên camera sau `facingMode: "environment"`, gắn `playsInline` + `muted` chuẩn iOS Safari, cleanup `stream.getTracks().forEach(t => t.stop())` khi unmount/đổi tab; khung ngắm tâm + nhắc khoảng cách *"Giữ máy cách linh kiện 15–20 cm"* cho Quét đơn; khung 4 góc ArUco + nhắc *"Gạt tách rời từng món"* cho Quét bàn; nút chọn ảnh từ thư viện `<input type="file" accept="image/*" multiple />` phục vụ test/demo Đồ án)
    - `apps/web/src/components/scan/MultiViewTray.tsx` (thanh tiến độ `1/3, 2/3, 3/3` góc đã chụp kèm thumbnail xem trước, cho phép xóa từng góc chụp lỗi hoặc bấm Quét ngay từ 1–4 góc)
    - `apps/web/src/components/scan/ScanResultSheet.tsx` (Bottom Sheet trượt mượt sau khi quét đơn: hiển thị ảnh mẫu Top 1 + điểm tự tin, nút gạt nhanh Top 2 / Top 3, dải **Variant Chips** kích thước kèm giá VNĐ, ô lọc nhanh theo số đo `mm` hoặc tên cỡ, nút **"Thêm vào POS"** và tự gửi `PATCH /api/scan/logs/[id]`; xử lý đẹp trạng thái `below_threshold` *"Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công"* và `AI_OFFLINE`)
    - `apps/web/src/app/scan/page.tsx` (lắp ráp đầy đủ 2 chế độ: Quét đơn mở Bottom Sheet, Quét bàn đẩy thẳng dữ liệu vào `usePosStore` và chuyển sang `/pos`)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`; kiểm tra bằng mắt trên Mobile Viewport (375px–430px) không tràn ngang, nút chụp dễ bấm bằng ngón cái.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-4.2): build /scan camera viewport for single multiview and aruco table scan with result sheet"`

- [x] **Task 4.3 — Màn hình `/pos` (Visual Verification & Sửa 1 chạm) & `/catalog` (Tra cứu thủ công + Fallback)**
  - **Context/Skill cần đọc:** `.agents/skills/pwa-camera-pos/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/components/pos/VisualVerificationStrip.tsx` (hiển thị ảnh mặt bàn `warpedTableImage` có vẽ overlay khung bao + nhãn số thứ tự `#1, #2...` bằng SVG chuẩn tọa độ normalized; chạm vào số trên ảnh sẽ highlight đúng dòng POS tương ứng để nhân viên đối chiếu trong 1 giây)
    - `apps/web/src/components/pos/PosItemRow.tsx` (Tên nhóm, nút chọn đổi biến thể kích thước nhanh, bộ điều khiển `- / Số lượng / +`, đơn giá, thành tiền, nút xóa món, và **2 chip Sửa 1 chạm Top 2 / Top 3** hiện trực tiếp khi độ tự tin ở mức trung bình — mỗi lần sửa tự cập nhật `is_corrected = true` lên `scan_logs`)
    - `apps/web/src/app/pos/page.tsx` (Split-view trên Tablet / Stacked trên Mobile; Sticky Footer hiển thị **Tổng tiền tạm** cỡ lớn, ô nhập chiết khấu/ghi chú tay, nút **"Quét thêm món"**, nút **"Xong / Đơn mới"**)
    - `apps/web/src/components/catalog/VariantPickerModal.tsx` (chọn nhanh cỡ và thêm thẳng vào POS)
    - `apps/web/src/app/catalog/page.tsx` (thanh tìm kiếm theo tên/SKU, bộ lọc chip theo Danh mục, lưới thẻ sản phẩm hiển thị ảnh đại diện + dải giá, và banner rõ ràng khi được chuyển hướng từ trạng thái `AI_OFFLINE`)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-4.3): build /pos with visual verification strip, 1-tap correction and /catalog fallback"`

---

## PHASE 5: ADMIN STUDIO & ĐỒ ÁN ANALYTICS

- [x] **Task 5.1 — Xác thực Admin (`proxy.ts`, `/admin/login`) & Quản lý sản phẩm (`/admin/products`)**
  - **Context/Skill cần đọc:** `.agents/skills/supabase-pgvector/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/middleware.ts` (refresh Supabase session và chặn mọi truy cập chưa đăng nhập Admin vào `/admin/*`, trừ `/admin/login`)
    - `apps/web/src/app/admin/layout.tsx` (Sidebar/Header khu vực Quản trị với 3 mục: Sản phẩm, Nạp mẫu AI, Phân tích Đồ án + nút quay về `/scan` & Đăng xuất)
    - `apps/web/src/app/admin/login/page.tsx` (Form đăng nhập Email/Mật khẩu sạch sẽ bằng Supabase Auth)
    - `apps/web/src/components/admin/VariantInlineTable.tsx` (bảng sửa trực tiếp SKU, nhãn kích thước, `length_mm`, `width_mm`, `diameter_mm`, `price` VNĐ và thêm dòng biến thể mới ngay trong trang chi tiết nhóm)
    - `apps/web/src/app/admin/products/page.tsx` (bảng danh sách Nhóm sản phẩm: tìm kiếm, lọc danh mục, số biến thể, số vector mẫu đã nạp, bật/tắt trạng thái, nút `+ Tạo nhóm mới`)
    - `apps/web/src/app/admin/products/[id]/page.tsx` (chi tiết nhóm: sửa thông tin, quản lý ảnh mẫu vector đã nạp, và `VariantInlineTable`)
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`; xác nhận vào `/admin/products` khi chưa đăng nhập sẽ redirect về `/admin/login`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-5.1): add admin auth middleware, login page and product/variant inline management"`

- [x] **Task 5.2 — Studio Nạp Mẫu AI Không Cần Retrain (`/admin/onboarding`)**
  - **Context/Skill cần đọc:** `.agents/skills/pwa-camera-pos/SKILL.md`, `.agents/skills/ai-proxy-gateway/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/components/admin/OnboardingStepper.tsx` (Stepper 4 bước mượt mà trên cả điện thoại lẫn máy tính):
      - **Bước 1 — Thông tin nhóm:** Tên nhóm sản phẩm, chọn danh mục, chọn `measure_type` (`length_width`, `diameter`, `teeth_count`, `none`), mô tả.
      - **Bước 2 — Chụp 3–5 góc tiêu chuẩn:** Dùng lại `CameraViewport` (hoặc tải ảnh từ thư viện) với hướng dẫn từng góc (`top`, `angled_45`, `side`, `closeup`). Gọi ngay `POST /api/admin/onboarding/embed`, hiện cảnh báo trực quan nếu ảnh mờ/lóa sáng inox để chụp lại ngay lập tức.
      - **Bước 3 — Bảng kích thước & giá:** Nhập nhanh danh sách biến thể (`M6x20`, `M8x30`...) kèm `length_mm`, `width_mm`, `diameter_mm`, `price` VNĐ (hỗ trợ nhân bản dòng nhanh).
      - **Bước 4 — Chạy thử quét kiểm tra tức thì:** Nút bấm chụp 1 góc kiểm tra ngay để xác nhận linh kiện mới nạp đã lên Top 1 với điểm Cosine Similarity `> 0.72` mà không cần train lại model.
    - `apps/web/src/app/admin/onboarding/page.tsx`
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-5.2): build 4-step zero-retraining ai onboarding studio"`

- [x] **Task 5.3 — Dashboard Thống Kê Thực Nghiệm Đồ Án (`/admin/analytics`)**
  - **Context/Skill cần đọc:** `.agents/skills/supabase-pgvector/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `apps/web/src/app/admin/analytics/page.tsx`
    - `apps/web/src/components/admin/AnalyticsDashboard.tsx`
  - **Chi tiết kỹ thuật:**
    - Đọc dữ liệu thực tế từ `/api/admin/analytics` (tổng hợp trên bảng `scan_logs`):
      - 4 thẻ KPI chính: **Tỉ lệ đúng Top-1 (%)**, **Tỉ lệ đúng Top-3 (%)**, **Độ trễ trung bình (ms)** (tách riêng `single_multiview` vs `multi_table`), và **Tổng lượt quét thực nghiệm**.
      - Bảng **Top nhóm sản phẩm hay bị người dùng sửa lại nhất** (gợi ý Admin cần bổ sung ảnh mẫu hoặc cải thiện ánh sáng cho nhóm đó).
      - Bộ lọc theo khoảng ngày & chế độ quét + Nút **"Xuất CSV báo cáo Đồ án"** tải trực tiếp bảng dữ liệu thực nghiệm phục vụ vẽ biểu đồ báo cáo khóa luận.
  - **Verify:** `cd apps/web && npm run build` đạt `Exit code 0`.
  - **Git Checkpoint:** `git add . ; git commit -m "feat(phase-5.3): add experimental analytics dashboard and csv export for thesis evaluation"`

---

## PHASE 6: HYBRID DEPLOYMENT, BENCHMARK ĐỒ ÁN & PRODUCTION AUDIT

- [x] **Task 6.1 — Đóng gói Docker Compose Local + Cloudflare Tunnel HTTPS & Chuẩn bị Deploy Vercel**
  - **Context/Skill cần đọc:** `AGENTS.md`, `SPEC.md` (mục Hybrid Deployment).
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/docker-compose.yml` (mount thư mục `./weights` chỉ đọc, cấu hình restart policy `unless-stopped`, healthcheck `GET /health`, giới hạn RAM hợp lý cho PC cá nhân)
    - `docs/DEPLOYMENT.md` (hướng dẫn từng bước: (1) chạy `docker compose up -d` trên PC quán, (2) mở HTTPS bằng `cloudflared tunnel`, (3) deploy `apps/web` lên Vercel với Root Directory = `apps/web`, (4) chuyển đổi sang Modal/RunPod ở GĐ 2 chỉ bằng cách đổi 1 biến `AI_ENGINE_URL` không sửa code)
    - `apps/web/vercel.json` (nếu cần cấu hình `maxDuration` cho API Routes)
  - **Verify:**
    - `docker compose -f services/ai-engine/docker-compose.yml config` hợp lệ 100%.
    - `cd apps/web && npm run build` đạt `Exit code 0`.
  - **Git Checkpoint:** `git add . ; git commit -m "chore(phase-6.1): add docker compose local setup and hybrid cloud deployment guide"`

- [x] **Task 6.2 — Script Benchmark Đồ Án (30 Nhóm Linh Kiện) & Full System Security/UX Audit**
  - **Context/Skill cần đọc:** `AGENTS.md`, toàn bộ 4 file `.agents/skills/*/SKILL.md`.
  - **Scope Lock (Tạo/Sửa):**
    - `services/ai-engine/scripts/benchmark_accuracy.py` (script chạy đánh giá định lượng trên tập ảnh test chia thư mục theo nhóm sản phẩm: xuất bảng Top-1 Accuracy, Top-3 Accuracy, độ trễ trung bình ms, phân bố điểm Similarity để chọn ngưỡng tối ưu thay vì đoán mò `0.72`, và Confusion Matrix dạng CSV)
    - Rà soát bảo mật & vận hành toàn dự án:
      1. Quét `apps/web/src/` xác nhận 0 chỗ lộ `SUPABASE_SERVICE_ROLE_KEY`, `AI_ENGINE_API_KEY` hoặc `AI_ENGINE_URL` ra phía Client.
      2. Quét `services/ai-engine/` xác nhận 0 import database, 0 model YOLO pre-trained sai tập nhãn.
      3. Kiểm tra `npm run build` trong `apps/web` và `pytest` trong `services/ai-engine` đều xanh 100%.
  - **Verify:** Toàn bộ bộ test Python + Next.js production build đạt `Exit code 0`, không còn cảnh báo bảo mật.
  - **Git Checkpoint:** `git add . ; git commit -m "chore(phase-6.2): add thesis accuracy benchmark script and complete full system audit"`

---

## NHẬT KÝ BÀN GIAO PHIÊN LÀM VIỆC (SESSION HANDOVER LOG)

> *Sau mỗi phiên chat dài hoặc khi sắp chạm hạn mức Quota, AI sẽ cập nhật 3 dòng ngắn dưới đây trước khi bạn mở phiên mới:*
- **Task hoàn thành gần nhất:** `Task 6.2 (benchmark_accuracy.py, test_benchmark_script.py & Full 4-Layer Security/Architecture Audit)`
- **Task kế tiếp cần làm:** `Hoàn thành 18 / 18 Atomic Tasks — Sẵn sàng export ONNX weights, chạy benchmark thực nghiệm và deploy Vercel + Cloudflare Tunnel theo docs/DEPLOYMENT.md`
- **Lưu ý / Rủi ro đang mở:** `Toàn bộ 27/27 pytest, next build --webpack, docker compose config và kiểm tra bảo mật 59 file TS/TSX đều xanh 100%; không có lỗ hổng bảo mật hay rò rỉ scope P1.`
