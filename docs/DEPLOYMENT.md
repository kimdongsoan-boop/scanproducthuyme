# Hướng Dẫn Triển Khai ScanProduct (Hybrid Local AI + Vercel + Supabase)

Tài liệu này hướng dẫn từng bước triển khai hoàn chỉnh **ScanProduct** cho cả mục đích **Demo Đồ án** (Quick Tunnel trong 1 phút) và **Vận hành thực tế tại cửa hàng** (Docker + Named Cloudflare Tunnel), đồng thời hỗ trợ nâng cấp lên **Cloud GPU** ở Giai đoạn 2 mà không phải sửa bất kỳ dòng code nào.

---

## 1. Kiến trúc triển khai Hybrid (Giai đoạn 1 → Giai đoạn 2)

```text
┌────────────────────────────┐
│  Điện thoại PWA (Vercel)   │  HTTPS bắt buộc cho getUserMedia()
│  /scan · /pos · /catalog   │  Resize ≤800px JPEG 0.8 trước khi gửi
└─────────────┬──────────────┘
              │ HTTPS (Same-origin /api/*)
              ▼
┌──────────────────────────────────────────┐
│  Next.js BFF Proxy & Admin (Vercel)      │
│  • Tiêm header bí mật X-AI-API-Key       │──────► Supabase Cloud
│  • Timeout 8000ms (fallback /catalog)    │        (pgvector HNSW + Auth + Storage)
└─────────────┬────────────────────────────┘
              │ HTTPS (Cloudflare Tunnel)
              ▼
┌──────────────────────────────────────────┐
│  AI Engine Stateless 100% (Docker)       │
│  FastAPI + ONNX Runtime (DINOv2 384-dim) │
│  • GĐ1: PC quán / Laptop (127.0.0.1:8000)│
│  • GĐ2: Modal / RunPod / Cloud Run GPU   │
└──────────────────────────────────────────┘
```

---

## 2. Bước 1 — Thiết lập Supabase (Database, pgvector HNSW, Storage & Admin)

1. Tạo project mới trên [Supabase Dashboard](https://supabase.com/dashboard).
2. Vào **SQL Editor**, chạy toàn bộ nội dung file `supabase/schema.sql`, sau đó chạy `supabase/seed.sql` để tạo sẵn 5 danh mục cơ khí mẫu.
3. Vào **Storage**, xác nhận bucket **`product-images`** đã tồn tại ở chế độ **Public** (được tạo từ `schema.sql`).
4. Tạo tài khoản Admin:
   - Vào **Authentication → Users → Add user → Create new user** (nhập email/mật khẩu đăng nhập `/admin/login`).
   - Quay lại **SQL Editor** và chạy lệnh cấp quyền `admin` trên bảng `public.users`:
   ```sql
   UPDATE public.users
   SET role = 'admin'
   WHERE email = 'admin@cuahang.vn';
   ```
5. Vào **Project Settings → API** lưu lại 3 khóa: `Project URL`, `anon public`, và `service_role` (chỉ đặt trên Server/Vercel, tuyệt đối không gắn `NEXT_PUBLIC_`).

---

## 3. Bước 2 — Chuẩn bị Model ONNX & In Thảm A4 ArUco (Chạy 1 lần)

Thực hiện tại máy dev trong thư mục `services/ai-engine/`:

1. **Xuất model DINOv2-small (`384-dim`) sang ONNX:**
   ```powershell
   cd services/ai-engine
   python -m venv .venv-export
   .\.venv-export\Scripts\Activate.ps1
   pip install -r scripts/requirements-export.txt
   python scripts/export_models.py --model dinov2
   ```
   - Kiểm tra file `services/ai-engine/weights/dinov2_vits14.onnx` đã được tạo và verify output shape `(1, 384)`.
   - File `weights/fastsam_s.onnx` là tùy chọn; nếu chưa có, luồng quét đơn vẫn chạy ổn định với fallback `center_crop`.

2. **Sinh và in Thảm A4 ArUco (300 DPI):**
   ```powershell
   python scripts/generate_aruco_mat.py
   ```
   - Lệnh xuất file `services/ai-engine/scripts/aruco_mat_a4_300dpi.png` (`2480×3508 px`, 4 mã góc `DICT_4X4_50` ID `0..3`).
   - **LƯU Ý BẮT BUỘC KHI IN:** Trong hộp thoại in PDF/Ảnh trên Windows hoặc macOS, chọn khổ giấy **A4** và bắt buộc chọn **Actual Size / Scale 100%** (tắt hoàn toàn tùy chọn *Fit to Page* / *Shrink to Fit*). Dán tờ giấy lên mặt bàn/tấm bìa phẳng, nền tối ít bóng lóa để sai số đo kích thước `mm` giữ dưới `±1.5 mm`.

---

## 4. Bước 3 — Chạy AI Engine bằng Docker trên PC Quán / Laptop

1. Tạo file `services/ai-engine/.env` từ mẫu `.env.example`:
   ```powershell
   cd services/ai-engine
   Copy-Item .env.example .env
   ```
2. Sửa `AI_ENGINE_API_KEY` trong `services/ai-engine/.env` thành chuỗi bí mật ngẫu nhiên mạnh (VD sinh nhanh bằng PowerShell):
   ```powershell
   [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
   ```
3. Build và khởi chạy container (mount chỉ đọc thư mục `./weights` và chỉ bind về `127.0.0.1:8000`):
   ```powershell
   docker compose up -d --build
   ```
4. Kiểm tra healthcheck local:
   ```powershell
   curl.exe http://127.0.0.1:8000/health
   ```
   Kết quả chuẩn phải có `"models_detail":{"dinov2":true,...}` và `"embedding_dim":384`.

---

## 5. Bước 4 — Mở HTTPS miễn phí bằng Cloudflare Tunnel

Trình duyệt di động yêu cầu endpoint AI đi qua Next.js Proxy HTTPS (không gọi HTTP localhost từ Vercel).

### Cách A: Quick Tunnel (Demo Đồ án nhanh trong 10 giây)
Không cần domain hay tài khoản Cloudflare:
```powershell
cloudflared tunnel --url http://127.0.0.1:8000
```
Copy URL tạm dạng `https://xxxx-xxxx.trycloudflare.com` dán vào biến `AI_ENGINE_URL` trên Vercel.

### Cách B: Named Tunnel cố định (Vận hành thực tế tại cửa hàng)
1. Tạo Tunnel trong **Cloudflare Zero Trust → Networks → Tunnels**, lấy **`CLOUDFLARE_TUNNEL_TOKEN`**.
2. Cấu hình Public Hostname (VD: `ai.tenmienban.com`) trỏ Service URL về **`http://ai-engine:8000`** (nếu chạy bằng Compose profile bên dưới) hoặc `http://127.0.0.1:8000` (nếu chạy `cloudflared` trực tiếp trên Windows/Linux).
3. Lưu `CLOUDFLARE_TUNNEL_TOKEN=...` vào `services/ai-engine/.env` rồi bật cả AI Engine lẫn Tunnel bằng 1 lệnh:
   ```powershell
   docker compose --profile tunnel up -d
   ```

---

## 6. Bước 5 — Deploy Frontend PWA lên Vercel

1. Import repository GitHub lên **Vercel Dashboard**.
2. Trong phần **Build & Development Settings**:
   - **Root Directory:** `apps/web`
   - **Framework Preset:** Next.js
   - **Build Command:** giữ mặc định `npm run build` (đã cấu hình `next build --webpack` để `@serwist/next` biên dịch `public/sw.js`).
   - File `apps/web/vercel.json` sẽ tự áp dụng `Cache-Control` chuẩn cho PWA `/sw.js`, `/manifest.json` và `maxDuration: 10s` cho API Routes `/api/scan/*`, `/api/admin/onboarding/embed`.
3. Khai báo đầy đủ **6 biến môi trường** trên Vercel:

| Biến môi trường | Phạm vi | Giá trị / Ghi chú |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Client + Server | Project URL của Supabase (`https://xxx.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client + Server | Anon public key từ Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | **Chỉ Server** (KHÔNG `NEXT_PUBLIC_`) | Service Role key để ghi `scan_logs`, Storage & quản trị |
| `AI_ENGINE_URL` | **Chỉ Server** (KHÔNG `NEXT_PUBLIC_`) | URL HTTPS Cloudflare Tunnel (VD: `https://ai.tenmienban.com`, không có `/` cuối) |
| `AI_ENGINE_API_KEY` | **Chỉ Server** (KHÔNG `NEXT_PUBLIC_`) | Khớp 100% giá trị `AI_ENGINE_API_KEY` trong `services/ai-engine/.env` |
| `SIMILARITY_THRESHOLD` | Chỉ Server | Mặc định `0.72` |

4. Bấm **Deploy** và kiểm tra `https://<domain-vercel>/admin/login` + `https://<domain-vercel>/scan`.

---

## 7. Bước 6 — Nâng cấp lên Cloud GPU Serverless (Giai đoạn 2 — Zero Code Change)

Vì `services/ai-engine` được thiết kế **Stateless 100%** (không chứa driver hay kết nối PostgreSQL), việc chuyển từ PC quán sang Cloud GPU không đòi hỏi sửa bất kỳ dòng code nào:

1. Push Docker Image từ `services/ai-engine/Dockerfile` lên **Container Registry** hoặc deploy trực tiếp lên **Modal / RunPod / Google Cloud Run (GPU)**.
2. Đính kèm file `dinov2_vits14.onnx` (và `fastsam_s.onnx` nếu dùng) vào `/app/weights`, thiết lập biến môi trường `AI_ENGINE_API_KEY` giống trên Vercel.
3. Trên **Vercel → Project Settings → Environment Variables**, chỉ cần sửa duy nhất giá trị biến **`AI_ENGINE_URL`** sang endpoint HTTPS của Modal/RunPod/Cloud Run rồi **Redeploy**.

---

## Bảng xử lý sự cố nhanh

| Triệu chứng | Nguyên nhân phổ biến | Cách khắc phục ngay |
| :--- | :--- | :--- |
| App hiện **"AI Offline — Chuyển sang tra cứu danh mục"** | PC chứa AI tắt, Docker chưa chạy, hoặc Quick Tunnel hết hạn khi khởi động lại | Kiểm tra `docker ps`, xem log tunnel, hoặc cập nhật lại `AI_ENGINE_URL` mới trên Vercel; thu ngân vẫn tra giá bình thường qua `/catalog`. |
| Bấm mở Camera trên iOS Safari bị đen hoặc báo từ chối | Mở trang bằng HTTP không có chứng chỉ SSL (trừ `localhost`), hoặc vừa bấm từ chối quyền | Luôn truy cập qua domain HTTPS (`*.vercel.app`) và vào Cài đặt Safari cho phép Camera, hoặc dùng nút **Thư viện** tải ảnh test. |
| Quét bàn báo **`ARUCO_NOT_FOUND`** liên tục | Tờ A4 bị che khuất 1 mã góc, ánh đèn rọi thẳng gây lóa mã ArUco, hoặc camera chụp quá sát | Căn đủ cả 4 mã góc đen trên nền ít chói; nếu không cần đo kích thước mm tự động, gạt tắt nút **"Đo mm bằng thảm ArUco"** trên màn hình `/scan`. |
| Số đo kích thước `mm` trên `/pos` lệch `> 3 mm` | Khi in file `aruco_mat_a4_300dpi.png` đã chọn nhầm *Fit to Page* làm co tỉ lệ giấy | Đo lại chiều ngang vùng viền A4 ngoài cùng hoặc in lại đúng **Scale 100% / Actual Size** trên giấy A4 chuẩn (`210×297 mm`). |
