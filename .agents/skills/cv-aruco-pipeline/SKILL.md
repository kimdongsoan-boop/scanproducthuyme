---
name: cv-aruco-pipeline
description: >-
  Use this skill when writing or modifying computer vision, image preprocessing,
  ArUco homography, contour measurement, or ONNX Runtime inference code inside
  services/ai-engine/. Enforces 100% stateless execution, startup singleton ONNX
  loading, DINOv2-small (384-dim L2-normalized) + FastSAM-s, ArUco A4 (210x297mm)
  homography, CLAHE anti-glare, Adaptive Threshold/Contours + cv2.minAreaRect, and
  strictly forbids pre-trained YOLOv8-OBB (DOTA) or YOLOv11n (COCO).
---

# Computer Vision & ArUco ONNX Pipeline Skill

## 1. Nguyên tắc bất biến của `services/ai-engine/`

1. **100% Stateless:** KHÔNG cài `supabase-py`, KHÔNG gọi DB/Storage, KHÔNG giữ state phiên người dùng.
2. **Model cố định (KHÔNG YOLO):**
   - Feature Extractor: **DINOv2-small ONNX** (`dinov2-vits14.onnx`) → `vector(384)` L2-normalized.
   - Single-scan Foreground Segmentation: **FastSAM-s ONNX** (`fastsam-s.onnx`).
   - Multi-scan Table Detection: **Classical OpenCV** (ArUco + Homography + CLAHE + Adaptive Threshold/Contours + `cv2.minAreaRect`).
   - **CẤM TUYỆT ĐỐI** sử dụng pre-trained `YOLOv8-OBB` (DOTA) hoặc `YOLOv11n` (COCO).
3. **Singleton ONNX Runtime Session:**
   - Load `onnxruntime.InferenceSession` cho DINOv2-small và FastSAM-s **đúng 1 lần khi startup FastAPI** trong `lifespan` context manager (`app/main.py`).
   - Lưu session vào `app.state` hoặc singleton service instance. **KHÔNG BAO GIỜ** load lại `.onnx` trong hàm xử lý request.
   - Cấu hình `providers=["CUDAExecutionProvider", "CPUExecutionProvider"]` để tự fallback CPU mượt mà.
4. **Bảo mật & Sync:**
   - Mọi endpoint `/v1/*` bắt buộc verify header `X-AI-API-Key` qua FastAPI dependency (`deps.py`).
   - Đồng bộ Pydantic schemas (`app/schemas/`) với `apps/web/src/types/ai.ts`.

---

## 2. Pipeline A — Quét bàn nhiều món (`POST /v1/scan/multi`)

Thực hiện **đúng thứ tự** 7 bước sau:

1. **Blur Check (Laplacian):**
   - Chuyển ảnh sang grayscale → tính `blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())`.
   - Nếu `blur_score < 100.0` → raise HTTP `400` (`IMAGE_BLURRY`) kèm `blur_score` và `blur_threshold = 100.0`.
2. **Phát hiện 4 góc ArUco A4 (`DICT_4X4_50`):**
   - Dùng `cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))`.
   - Nếu phát hiện `< 4` markers → raise HTTP `422` (`ARUCO_INSUFFICIENT`) kèm `markers_found` và `markers_detected_ids`.
3. **Homography duỗi phẳng về tỉ lệ `210 x 297 mm` (A4):**
   - Xác định 4 điểm góc chuẩn của tấm lót A4 theo thứ tự nhất quán (Top-Left, Top-Right, Bottom-Right, Bottom-Left — dùng tâm hoặc góc ngoài tương ứng theo quy chuẩn in `aruco-mat.pdf`).
   - Tính ma trận phối cảnh `H, _ = cv2.findHomography(src_pts, dst_pts)` (hoặc `cv2.getPerspectiveTransform`).
   - Chọn tỉ lệ quy đổi cố định (ví dụ `SCALE_PX_PER_MM = 4.0` → ảnh duỗi phẳng kích thước `840 x 1188 px`, `pixel_per_mm = 4.0`).
   - Thực hiện `warped = cv2.warpPerspective(image, H, (target_w, target_h))`.
4. **CLAHE cân bằng sáng chống lóa inox/kim loại:**
   - Chuyển `warped` sang không gian màu `LAB`.
   - Áp dụng `cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))` lên kênh `L` (Lightness) để giảm cháy sáng trên inox/thép mạ mà giữ nguyên vân ren/biên dạng.
   - Ghép lại và chuyển về BGR/RGB.
5. **Adaptive Threshold / Contours + `cv2.minAreaRect` đo mm:**
   - Mask bỏ vùng biên chứa 4 marker ArUco ở 4 góc để không nhận nhầm marker thành linh kiện.
   - Chuyển grayscale → `cv2.GaussianBlur(..., (5, 5), 0)` → `cv2.adaptiveThreshold` (tách vật thể khỏi nền nhám đồng đều) + morphology (`MORPH_CLOSE` / `MORPH_OPEN`) để liền khối linh kiện có lỗ (như long đền, vòng bi) và khử nhiễu hạt.
   - Gọi `cv2.findContours(..., cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)`.
   - Lọc contour theo diện tích tối thiểu/tối đa hợp lý (bỏ nhiễu quá nhỏ).
   - Với mỗi contour hợp lệ, tính Oriented Bounding Box bằng **`rect = cv2.minAreaRect(contour)`** → `((cx, cy), (w_px, h_px), angle)`:
     - `measured_length_mm = round(max(w_px, h_px) / pixel_per_mm, 2)`
     - `measured_width_mm  = round(min(w_px, h_px) / pixel_per_mm, 2)`
6. **Cắt từng vật thể & Trích xuất DINOv2-small ONNX:**
   - Crop vùng vật thể quanh OBB từ ảnh đã CLAHE (thêm padding nhỏ ~10% để không mất mép ren/đầu ốc, clip trong biên ảnh).
   - Tiền xử lý đầu vào DINOv2 (resize theo input shape model, RGB `[0..1]`, ImageNet mean `[0.485, 0.456, 0.406]`, std `[0.229, 0.224, 0.225]`, layout `NCHW`).
   - Chạy `DINOv2` ONNX → vector 384 chiều → **L2-normalize** (`vec / max(np.linalg.norm(vec), 1e-12)`).
7. **Annotate ảnh đối chiếu POS:**
   - Vẽ đa giác OBB (`cv2.boxPoints(rect)`) + nhãn số thứ tự (`#0`, `#1`, ...) rõ nét lên ảnh `warped` → encode JPEG base64 (`annotated_image_base64`).

---

## 3. Pipeline B — Quét đơn (`POST /v1/scan/single`) & Onboarding (`POST /v1/onboarding/embed`)

1. **Validate & Blur Check từng ảnh:**
   - Kiểm tra `1..4` ảnh (Quét đơn) hoặc `3..5` ảnh + `angle_tags` (Onboarding).
   - Tính Laplacian variance từng ảnh (`threshold = 100.0`).
   - Ảnh có `blur_score < 100.0` bị đánh dấu mờ (`rejected`). Nếu **tất cả** ảnh đều mờ → raise HTTP `400` (`ALL_FRAMES_BLURRY`).
2. **FastSAM-s ONNX tách vật thể trung tâm:**
   - Chạy `fastsam-s.onnx` trên từng ảnh đạt nét để lấy mask vật thể nổi bật ở vùng trung tâm ảnh (loại bỏ nền tay cầm, mặt bàn quầy).
   - Tìm bounding box của mask trung tâm tốt nhất (có padding ~10%). Nếu FastSAM không trả mask hợp lệ, fallback về center crop an toàn (tỉ lệ 75% trung tâm) để pipeline không bị gãy.
3. **CLAHE + DINOv2-small ONNX:**
   - Áp dụng CLAHE (`clipLimit=2.0`, `tileGridSize=(8, 8)`) lên vùng crop → preprocess ImageNet → chạy `dinov2-vits14.onnx` → **L2-normalize** từng vector `float[384]`.
4. **Đầu ra theo endpoint:**
   - `/v1/scan/single`: Trả `query_vector` (mean pooling các vector đạt chuẩn nét rồi L2-normalize lại), `frame_vectors` (tùy chọn cho voting ở Gateway), `frames_accepted`, `frames_rejected`, `processing_time_ms`.
   - `/v1/onboarding/embed`: Trả mảng `embeddings` cho từng ảnh input (`vector: null, is_sharp: false` nếu mờ; `vector: float[384], is_sharp: true` nếu nét) kèm `accepted_count`, `rejected_count`.

---

## 4. Quy tắc hiệu năng & Kiểm thử

- Luôn giải phóng mảng trung gian lớn nếu cần, dùng `numpy` vectorized ops cho normalize/mean pooling.
- Đảm bảo **L2 norm** của mọi vector trả về xấp xỉ `1.0` (`±1e-5`) và đúng `len(vector) == 384`.
- Khi sửa pipeline, viết/chạy unit tests (`pytest`) kiểm tra:
  - Ảnh mờ bị từ chối với `blur_score < 100.0`.
  - Ảnh thiếu ArUco trả đúng 422.
  - Homography + `minAreaRect` trên ảnh test A4 đo kích thước mm sai số trong ngưỡng cho phép.
  - Output vector đúng 384 chiều và chuẩn hóa L2.
