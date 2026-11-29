---
name: pwa-camera-pos
description: >-
  Use this skill when building or modifying PWA frontend UI, camera capture,
  client-side image compression, Zustand POS cart state, or offline fallback
  flows for /scan, /pos, /catalog, and /admin/onboarding. Enforces iOS Safari
  safe getUserMedia (playsInline, muted, MediaStream track cleanup), HTML5 Canvas
  compression (max 800px, JPEG 0.8), one-tap Top-2/Top-3 POS correction, fast
  Variant Chips, and graceful fallback to /catalog when AI Engine is offline.
---

# PWA Camera & POS Frontend Skill

## 1. Phạm vi áp dụng

Áp dụng cho UI Components, Hooks, Utils và Zustand Stores của 4 màn hình lõi trong `apps/web/src/`:
- `/scan` (Quét đơn đa góc & Quét bàn nhiều món + Result Bottom Sheet)
- `/pos` (Bảng tính tiền tạm + Visual Verification Strip + Sửa 1 chạm)
- `/catalog` (Tìm kiếm & Lọc danh mục thủ công + Fallback khi AI Offline)
- `/admin/onboarding` (Stepper 4 bước chụp 3–5 góc nạp mẫu AI)

---

## 2. Camera `getUserMedia` an toàn trên iOS Safari & Mobile PWA

Trình duyệt di động (đặc biệt iOS Safari) rất nhạy cảm với vòng đời `MediaStream`. Bắt buộc tuân thủ:

1. **Attributes bắt buộc trên `<video>`:**
   ```tsx
   <video
     ref={videoRef}
     playsInline
     muted
     autoPlay
     className="h-full w-full object-cover"
   />
   ```
   - Thiếu `playsInline` sẽ khiến iOS Safari bật trình phát fullscreen; thiếu `muted` có thể bị chặn autoplay.

2. **MediaTrackConstraints an toàn:**
   - Dùng `{ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }`.
   - **KHÔNG** ép các constraint không được Safari hỗ trợ (như ép ống kính Macro hay `focusMode` cứng) vì dễ ném `OverconstrainedError` làm đen màn hình.

3. **Giải phóng Camera trong cleanup `useEffect`:**
   - Lưu `stream` vào `useRef<MediaStream | null>(null)` và cleanup **triệt để** khi unmount, đổi chế độ, hoặc tab bị ẩn (`visibilitychange`):
   ```typescript
   useEffect(() => {
     let active = true;
     // startCamera() -> gán streamRef.current = stream
     return () => {
       active = false;
       if (streamRef.current) {
         streamRef.current.getTracks().forEach((track) => track.stop());
         streamRef.current = null;
       }
       if (videoRef.current) {
         videoRef.current.srcObject = null;
       }
     };
   }, []);
   ```
   - Điều này ngăn kẹt phần cứng camera khi chuyển route giữa `/scan`, `/pos`, và `/admin/onboarding`.

4. **Fallback Input File & Hướng dẫn trực quan:**
   - Luôn có nút chọn ảnh từ thư viện (`<input type="file" accept="image/*" />`) bên cạnh nút chụp để hỗ trợ trường hợp từ chối quyền camera hoặc test demo.
   - Hiển thị guide overlay rõ ràng:
     - Quét đơn: `"Giữ máy cách linh kiện 15–20 cm"` + chỉ báo góc đã chụp (`1/3`, `2/3`, `3/3`).
     - Quét bàn: `"Gạt tách rời từng món — Căn đủ 4 góc ArUco trên tấm lót A4"`.

---

## 3. Nén ảnh Client qua HTML5 Canvas (Bắt buộc trước mọi Request)

Mọi ảnh từ `<video>` frame hoặc `<input type="file">` **BẮT BUỘC** đi qua helper `apps/web/src/lib/image-utils.ts` trước khi tạo `FormData`:

1. **Resize cạnh dài tối đa `800px`** (`IMAGE_MAX_DIMENSION_PX = 800`), giữ nguyên tỉ lệ khung hình (không scale up nếu ảnh gốc nhỏ hơn 800px).
2. **Encode JPEG quality `0.80`** (`IMAGE_JPEG_QUALITY = 0.80`) bằng `canvas.toBlob(resolve, 'image/jpeg', 0.80)`:
   - Mỗi ảnh đầu ra đạt ~`60–100 KB`, đảm bảo ≤ `500 KB`/ảnh và tổng `4–5` ảnh luôn `< 4 MB` (an toàn cho Next.js Route Handler & Vercel limit).
3. Nếu đọc ảnh từ `File`, nhớ gọi `URL.createObjectURL(file)` trong `try/finally` và `URL.revokeObjectURL(...)` ngay sau khi vẽ lên canvas để tránh rò rỉ bộ nhớ trên điện thoại.

---

## 4. Quản lý Giỏ POS Tạm bằng Zustand (`/pos` & `/scan`)

- Store `apps/web/src/stores/pos-store.ts` quản lý giỏ hàng **in-memory** (ở MVP không lưu đơn hàng vào DB; chỉ ghi `scan_logs` khi xác nhận).
- Cấu trúc mỗi dòng POS item cần hỗ trợ:
  - `id` (line item ID), `familyId`, `familyName`, `variantId`, `variantLabel`, `unit`, `unitPrice` (VNĐ integer), `quantity` (`1..999`), `similarityScore`.
  - **`topCandidates`**: Lưu sẵn danh sách gợi ý **Top 1 / Top 2 / Top 3** `product_families` (kèm `variants` của mỗi family) từ kết quả quét gần nhất.
- **Thao tác bắt buộc trên UI:**
  1. **Sửa 1 chạm (One-tap Correction):** Hiển thị chip gợi ý `Top 2` / `Top 3` ngay trên dòng POS (hoặc Result Bottom Sheet). Chạm vào chip sẽ chuyển sang family đó, chọn variant mặc định/gần nhất, và cập nhật `isCorrected = true` để ghi nhận cho `scan_logs`.
  2. **Variant Chips & Bộ lọc mm nhanh:** Trên Result Bottom Sheet (`/scan`) và khi chạm vào kích thước trên dòng POS (`/pos`), hiển thị danh sách kích thước dạng chips (`M6x20 — 2.000đ`, `M8x30 — 3.500đ`) kèm ô lọc theo số đo mm (`length_mm` / `width_mm` / `diameter_mm`).
  3. **Visual Verification Strip (`/pos`):** Khi đến từ luồng Quét bàn, render ảnh `annotated_image_base64` (có khung OBB và số thứ tự từng món) ở đầu `/pos` để nhân viên đối chiếu số lượng bằng mắt trong 1 giây.
  4. **Sticky Footer:** Tổng tiền tạm (`VNĐ` format chuẩn `vi-VN`), nút `+ Quét thêm món`, nút `Xong / Đơn mới` (cập nhật `confirmed_items` vào `scan_logs` rồi clear giỏ).
- **Guardrails:** KHÔNG render nút VietQR, nút in hóa đơn nhiệt, hay số lượng tồn kho trong UI POS/Catalog.

---

## 5. Trạng thái lỗi & Fallback mượt sang `/catalog`

Client tuyệt đối không được "treo trắng" khi có lỗi mạng hoặc lỗi AI:

- **`AI_OFFLINE` (HTTP 503 / Timeout 8s):**
  - Hiển thị thông báo rõ ràng: `"Máy chủ AI đang ngoại tuyến — Chuyển sang tra cứu danh mục"`.
  - Hiển thị nút hành động chính **"Tra cứu thủ công (/catalog)"** — khi chuyển sang `/catalog` và chọn sản phẩm, **giỏ POS hiện tại trong Zustand phải được giữ nguyên** để cộng dồn tiếp.
- **Dưới ngưỡng `0.72` (`results: []`):**
  - Hiển thị `"Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công"` kèm 2 nút: `Chụp lại` và `Tìm trong Danh mục`.
- **`BLURRY_IMAGE` (400) / `ARUCO_NOT_FOUND` (422):**
  - Giữ người dùng ở `/scan` (hoặc `/admin/onboarding`), hiển thị toast hướng dẫn cụ thể theo mã lỗi để chụp lại ngay mà không phải thao tác lại từ đầu.

---

## 6. Checklist kiểm tra trước khi hoàn thành

- [ ] `<video>` có đủ `playsInline`, `muted`, `autoPlay` và cleanup `track.stop()` khi unmount/đổi route chưa?
- [ ] Mọi ảnh upload có đều qua Canvas resize `≤ 800px`, JPEG `0.8` trước khi `fetch('/api/...')` chưa?
- [ ] POS Zustand có hỗ trợ đổi Top-2/Top-3 trong 1 chạm, Variant Chips, và giữ nguyên giỏ khi fallback sang `/catalog` không?
- [ ] Đã kiểm tra không có bất kỳ UI nào thuộc phạm vi P1 (VietQR, tồn kho, in hóa đơn) chưa?
