---
name: ai-proxy-gateway
description: >-
  Use this skill whenever creating or modifying Next.js Route Handlers that act as
  the BFF/API gateway between the PWA client and services/ai-engine—specifically
  /api/scan/single, /api/scan/multi, and /api/admin/onboarding/embed. Covers
  X-AI-API-Key injection, 8000ms AbortController timeout, <4MB payload guard,
  standardized error codes (BLURRY_IMAGE, ARUCO_NOT_FOUND, AI_OFFLINE), multi-frame
  voting with pgvector RPC, dimension matching, and async scan_logs recording.
---

# AI Proxy Gateway Skill (Next.js Route Handlers)

## 1. Phạm vi áp dụng

Áp dụng cho mọi Route Handler trong `apps/web/src/app/api/`:
- `POST /api/scan/single` → proxy sang `${AI_ENGINE_URL}/v1/scan/single`
- `POST /api/scan/multi` → proxy sang `${AI_ENGINE_URL}/v1/scan/multi`
- `POST /api/admin/onboarding/embed` → proxy sang `${AI_ENGINE_URL}/v1/onboarding/embed`

> **Lằn ranh bảo mật:** `AI_ENGINE_URL` và `AI_API_KEY` là server-only env vars. Tuyệt đối không dùng `NEXT_PUBLIC_`, không trả key hay URL nội bộ về trình duyệt.

---

## 2. Quy trình chuẩn trong mỗi Route Handler

### Bước 1: Auth Guard (riêng `/api/admin/*`)
- Với `POST /api/admin/onboarding/embed`, kiểm tra Supabase session qua `createServerClient()` (`server.ts`) và xác nhận user tồn tại trong bảng `users` với `role === 'admin'`. Nếu không đạt, trả `401` hoặc `403` ngay trước khi đọc body.

### Bước 2: Validate FormData & Giới hạn Payload `< 4MB`
- Đọc `await request.formData()`.
- Kiểm tra số lượng ảnh và MIME type (`image/jpeg`, `image/png`):
  - `/api/scan/single`: `1..4` files (`images`).
  - `/api/scan/multi`: đúng `1` file (`image`), optional `use_aruco` (`"true"` | `"false"`).
  - `/api/admin/onboarding/embed`: `3..5` files (`images`) + `angle_tags` khớp số lượng, thuộc `{'top', 'side', 'angled_45', 'closeup', 'other'}`.
- Tính tổng `file.size` của toàn bộ file trong request:
  - Mỗi ảnh không vượt quá `500_000` bytes (`500KB`).
  - **Tổng payload ảnh bắt buộc `< 4 * 1024 * 1024` bytes (`< 4MB`)** để giữ khoảng an toàn dưới giới hạn `4.5MB` serverless payload của Vercel.
  - Nếu vượt ngưỡng → trả ngay HTTP `413` với code `PAYLOAD_TOO_LARGE`.

### Bước 3: Forward sang AI Engine với `AbortController` (8000ms)
- Dùng `fetch` kèm `AbortController` timeout cứng **`8000` ms**:

```typescript
const AI_TIMEOUT_MS = 8_000;
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

try {
  const res = await fetch(`${process.env.AI_ENGINE_URL}${targetPath}`, {
    method: 'POST',
    headers: {
      'X-AI-API-Key': process.env.AI_API_KEY ?? '',
      // KHÔNG tự set Content-Type khi body là FormData để runtime tự sinh boundary
    },
    body: forwardFormData,
    signal: controller.signal,
    cache: 'no-store',
  });
  // ...
} finally {
  clearTimeout(timeoutId);
}
```

### Bước 4: Chuẩn hóa mã lỗi (Error Normalization)
Map mọi lỗi từ AI Engine hoặc lỗi mạng sang contract thống nhất cho Client UI (`apps/web/src/types/ai.ts`):

| Tình huống gốc | HTTP trả Client | Mã lỗi chuẩn (`error.code`) | Hành vi UI kỳ vọng |
| :--- | :--- | :--- | :--- |
| AI Engine trả 400 (`ALL_FRAMES_BLURRY`, `IMAGE_BLURRY`) | `400` | `BLURRY_IMAGE` | Báo chụp lại nét hơn, giữ khoảng cách 15–20cm |
| AI Engine trả 422 (`ARUCO_INSUFFICIENT`) | `422` | `ARUCO_NOT_FOUND` | Hiển thị số góc thấy được & hướng dẫn căn 4 góc A4 |
| AI Engine trả 422 (`VALIDATION_ERROR`) | `422` | `VALIDATION_ERROR` | Báo lỗi tham số upload |
| Tổng ảnh `>= 4MB` hoặc file `> 500KB` | `413` | `PAYLOAD_TOO_LARGE` | Yêu cầu nén lại ảnh ở client |
| `AbortError` (timeout > 8s), `ECONNREFUSED`, fetch failed, 502/503/504, tunnel lỗi | `503` | `AI_OFFLINE` | `"Máy chủ AI đang ngoại tuyến — Chuyển sang tra cứu danh mục"` |

---

## 3. Logic xử lý nghiệp vụ tại Gateway

### A. `/api/scan/single` — Multi-frame Voting & Family Matching
1. Nhận vector từ AI Engine:
   - Nếu AI Engine trả `frame_vectors` (mảng vector từng khung hình đạt nét) và/hoặc `query_vector` (vector trung bình L2-normalized):
   - **Chiến lược Multi-frame Voting:**
     - Nếu có `frame_vectors` (nhiều góc): gọi RPC `match_product_families` cho từng góc hoặc dùng `query_vector` (mean-pooled L2-normalized) nếu đã gộp tại AI Engine; khi gộp theo từng khung hình, cộng dồn điểm similarity theo `family_id` (ưu tiên family xuất hiện nhất quán ở nhiều góc với điểm trung bình/tổng cao nhất) và giữ nguyên quy tắc **mỗi family chỉ xuất hiện 1 lần** trong Top-3.
   - Lọc theo ngưỡng **`SIMILARITY_THRESHOLD = 0.72`**.
   - Lấy tối đa **Top 3** `product_families` đạt ngưỡng, sau đó query `product_variants` (`is_active = true`) thuộc các `family_id` đó để gắn vào kết quả.
2. Nếu không có family nào `>= 0.72`:
   - Trả HTTP **`200`** với `results: []` và `message: "Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công"`.
3. Ghi `scan_logs` bất đồng bộ (xem Mục 4).

### B. `/api/scan/multi` — Multi-Object Matching & POS Grouping
1. Nhận `detected_objects[]` (mỗi phần tử chứa `embedding[384]`, `bbox`, `measured_length_mm`, `measured_width_mm`, `detection_confidence`) và `annotated_image_base64` từ AI Engine.
2. Nếu `detected_objects` rỗng → trả HTTP `200` với `pos_items: []`, `annotated_image_base64`, và thông báo đặt tách rời linh kiện.
3. Với mỗi object:
   - Gọi RPC `match_product_families` với `embedding` (ngưỡng `0.72`, `match_count = 3`).
   - Nếu có Top-1 đạt ngưỡng: gọi RPC `match_variant_by_dimensions(p_family_id, measured_length_mm, measured_width_mm)` để chọn `product_variant` gần kích thước thực nhất, đồng thời trả kèm `top_candidates` (Top 1–3) để POS hỗ trợ sửa 1 chạm.
   - Nếu object dưới ngưỡng `0.72`: đánh dấu object là `unmatched` (vẫn giữ `object_index` và `bbox` để nhân viên đối chiếu trên ảnh annotated).
4. **Gom nhóm POS:** Gom các object match cùng `(family_id, variant_id)` thành 1 dòng POS với `quantity` cộng dồn và `subtotal = quantity * unit_price`.
5. Ghi `scan_logs` bất đồng bộ.

### C. `/api/admin/onboarding/embed` — Lưu Vector & Ảnh mẫu
1. Gửi `images` + `angle_tags` sang AI Engine `/v1/onboarding/embed`.
2. Lọc các phần tử có `is_sharp === true` và `vector !== null`.
3. Upload file ảnh tương ứng lên Supabase Storage bucket (dùng `admin.ts` sau khi đã verify admin ở Bước 1).
4. INSERT các bản ghi vào `product_embeddings` (`family_id`, `embedding`, `angle_tag`, `sample_image_url`).
5. Trả thống kê `accepted_count`, `rejected_count`, và danh sách góc mờ cần chụp lại (nếu có).

---

## 4. Ghi `scan_logs` bất đồng bộ (Non-blocking)

- Tuyệt đối **KHÔNG `await` việc ghi `scan_logs` làm nghẽn response trả kết quả quét về điện thoại**.
- Sử dụng `after()` của Next.js (App Router) hoặc promise catch-safe (`void insertScanLog(...).catch(console.error)`) dùng server-side `supabaseAdmin` (`admin.ts`).
- Dữ liệu ghi ban đầu gồm: `scan_mode` (`single_multiview` | `multi_table`), `latency_ms`, `detected_count`, `raw_predictions` (JSONB Top-3 `family_id`, `similarity_score`, `measured_*_mm`), `is_corrected = false`.
- Khi người dùng xác nhận giỏ hoặc đổi Top-2/Top-3 trên `/pos`, gọi một lightweight server action/API để cập nhật `confirmed_items` và `is_corrected = true` theo `scan_log_id`.

---

## 5. Checklist kiểm tra trước khi hoàn thành

- [ ] Đã kiểm tra `apps/web/src/types/ai.ts` khớp 100% với Pydantic schema bên `services/ai-engine` chưa?
- [ ] Có `AbortController` 8000ms và `clearTimeout` trong `finally` chưa?
- [ ] Có chặn tổng payload `>= 4MB` trước khi gọi AI Engine chưa?
- [ ] Lỗi timeout / network / 5xx có trả về `503` + `AI_OFFLINE` để Client fallback sang `/catalog` không?
- [ ] Ghi `scan_logs` có non-blocking và không làm chậm latency quét không?
