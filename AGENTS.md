# AGENTS.md — ScanProduct Project Constitution (Always-on)

> Tài liệu này là **Hiến pháp kỹ thuật (Always-on Rules)** cho dự án **ScanProduct** (Camera AI nhận diện & báo giá linh kiện cơ khí). Mọi agent khi làm việc trong repository này **BẮT BUỘC** tuân thủ tuyệt đối các quy tắc dưới đây.
> Tham chiếu chi tiết schema, API contracts và nghiệp vụ tại [SPEC.md](./SPEC.md). Nếu có xung đột giữa `SPEC.md` bản nháp ban đầu và `AGENTS.md` + `.agents/skills/`, **ưu tiên tuyệt đối theo `AGENTS.md` và `.agents/skills/`**.

---

## 1. Monorepo Layout

```text
scanproduct/
├── SPEC.md                 # Single Source of Truth (PRD, Contracts, Constants)
├── AGENTS.md               # Always-on Rules (file này)
├── TASKS.md                # Atomic Tasks checklist cho quá trình implement
├── .agents/skills/         # 4 On-demand Skills chuyên biệt
├── apps/web/               # Next.js (App Router) + TypeScript + Tailwind + Zustand + Serwist PWA
├── services/ai-engine/     # Python FastAPI + OpenCV + ONNX Runtime + Docker
└── supabase/               # schema.sql (PostgreSQL + pgvector + RPC + RLS)
```

---

## 2. Golden Architectural Boundaries (Lằn ranh đỏ)

1. **`services/ai-engine` là Stateless 100%:**
   - TUYỆT ĐỐI KHÔNG cài đặt `supabase-py`, psycopg, hay bất kỳ DB driver nào.
   - TUYỆT ĐỐI KHÔNG kết nối PostgreSQL/Supabase Storage.
   - TUYỆT ĐỐI KHÔNG chứa `SUPABASE_SERVICE_ROLE_KEY` trong code, `.env`, hay `Dockerfile`.
   - AI Engine chỉ nhận ảnh, xử lý OpenCV/ONNX và trả về JSON (`vector`, `bbox`, `measured_*_mm`, `blur_score`, `annotated_image_base64`). Mọi truy vấn DB/Storage thuộc trách nhiệm `apps/web`.

2. **Client KHÔNG bao giờ gọi trực tiếp `AI_ENGINE_URL`:**
   - Trình duyệt (PWA) chỉ gọi nội bộ Next.js API Route Handlers:
     - `/api/scan/single` → proxy tới `AI_ENGINE_URL/v1/scan/single`
     - `/api/scan/multi` → proxy tới `AI_ENGINE_URL/v1/scan/multi`
     - `/api/admin/onboarding/embed` → proxy tới `AI_ENGINE_URL/v1/onboarding/embed`
   - Route Handler phía server đính kèm header bí mật `X-AI-API-Key`.
   - TUYỆT ĐỐI KHÔNG đặt prefix `NEXT_PUBLIC_` cho `AI_ENGINE_URL` hay `AI_API_KEY`.

3. **Cố định Model AI & Vector Dimension:**
   - Embedding model cố định: **DINOv2-small ONNX** (`dinov2-vits14.onnx`) xuất vector L2-normalized **`VECTOR(384)`**.
   - Single-scan segmentation: **FastSAM-s ONNX**.
   - Multi-scan table detection: **OpenCV ArUco (`DICT_4X4_50`) + Homography (`210x297mm`) + CLAHE + Adaptive Threshold/Contours + `cv2.minAreaRect`**.
   - **TUYỆT ĐỐI KHÔNG dùng pre-trained `YOLOv8-OBB` (DOTA) hay `YOLOv11n` (COCO)** (quy tắc này thay thế mọi đề cập YOLO trước đó trong `SPEC.md`).

4. **Ranh giới Supabase Client:**
   - Dùng `@supabase/ssr` (KHÔNG dùng `@supabase/auth-helpers-nextjs`).
   - Tách biệt `client.ts`, `server.ts`, `admin.ts`. `SUPABASE_SERVICE_ROLE_KEY` chỉ tồn tại trong `server/admin.ts` ở phía server.

---

## 3. Schema Synchronization Rule

- Mọi thay đổi Pydantic model trong `services/ai-engine/app/schemas/` **BẮT BUỘC** phải đồng bộ ngay lập tức với TypeScript interfaces tương ứng trong `apps/web/src/types/ai.ts` trong cùng một task/commit.
- Không chấp nhận lệch tên field, kiểu dữ liệu, hoặc mã lỗi giữa FastAPI response và Next.js BFF gateway.

---

## 4. MVP Scope Lock (Giai đoạn 1)

**TUYỆT ĐỐI KHÔNG CODE** các tính năng P1 sau ở Giai đoạn 1:
- ❌ Thanh toán **VietQR** / cổng thanh toán tích hợp.
- ❌ Đóng gói **Capacitor** / Native Mobile App / Macro lens native / Bluetooth thermal printer.
- ❌ Quản lý **tồn kho** (trừ kho, cảnh báo hết hàng, bảng `inventory`).
- ❌ **Vision LLM fallback** (hay AI Onboarding auto-suggest từ bao bì).
- ❌ Lưu lịch sử đơn hàng (`orders`, `order_items`), báo cáo doanh thu, phân quyền bảng giá nhiều cấp, import/export Excel/CSV, Confusion Matrix dashboard.

Chỉ code đúng các màn hình & luồng P0 trong `SPEC.md`: `/scan`, `/pos` (in-memory Zustand), `/catalog`, `/admin/login`, `/admin/products`, `/admin/onboarding`, `/admin/analytics`, và `scan_logs`.

---

## 5. Workflow Protocol

1. **Atomic Task:** Luôn bám sát từng task nhỏ trong `TASKS.md`. Không tự ý gộp nhiều module lớn hoặc code lan man ngoài task hiện tại.
2. **Plan Before Edit:** Luôn lập kế hoạch (Plan) ngắn gọn, xác định rõ file sẽ chạm và kiểm tra ràng buộc trong `SPEC.md` / `AGENTS.md` trước khi sửa code.
3. **Verify Before Commit:** Chỉ `git commit` sau khi đã chạy kiểm tra typecheck/lint/build/unit test liên quan đạt **xanh** (pass toàn bộ).
4. **Hằng số cốt lõi không đổi:** Resize ảnh client max `800px` JPEG `0.8`, tổng payload `< 4MB`, proxy timeout `8000ms`, Laplacian blur threshold `100.0`, Cosine similarity threshold `0.72`.

---

## 6. On-Demand Skills Routing

Đọc kỹ `SKILL.md` tương ứng trong `.agents/skills/` trước khi thực hiện tác vụ thuộc các mảng sau:

| Khi làm việc với... | Kích hoạt Skill |
| :--- | :--- |
| Next.js Route Handlers (`/api/scan/*`, `/api/admin/onboarding/embed`), timeout, error mapping, voting, `scan_logs` | `.agents/skills/ai-proxy-gateway/SKILL.md` |
| SQL schema (`supabase/schema.sql`), pgvector HNSW, RPC, RLS policies, `@supabase/ssr` | `.agents/skills/supabase-pgvector/SKILL.md` |
| Python FastAPI, OpenCV, ArUco A4, Homography, CLAHE, Contours/`minAreaRect`, FastSAM-s & DINOv2-small ONNX | `.agents/skills/cv-aruco-pipeline/SKILL.md` |
| UI/UX `/scan`, `/pos`, `/catalog`, `/admin/onboarding`, `getUserMedia` iOS Safari, Canvas compress, Zustand POS | `.agents/skills/pwa-camera-pos/SKILL.md` |
