// ── Image Compression & Upload Limits ──
export const MAX_IMAGE_EDGE_PX = 800;
export const JPEG_QUALITY = 0.8;
export const MAX_SINGLE_IMAGE_BYTES = 500_000;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // < 4MB (safe under Vercel 4.5MB limit)

// ── Scan Frame Counts ──
export const SINGLE_SCAN_MIN_FRAMES = 1;
export const SINGLE_SCAN_MAX_FRAMES = 4;
export const ONBOARDING_MIN_FRAMES = 3;
export const ONBOARDING_MAX_FRAMES = 5;

// ── AI Proxy & Pipeline Thresholds ──
export const AI_PROXY_TIMEOUT_MS = 8_000;
export const DEFAULT_SIMILARITY_THRESHOLD = 0.72;
export const DINOV2_EMBEDDING_DIM = 384;
export const LAPLACIAN_BLUR_THRESHOLD = 100.0;

// ── POS & Storage ──
export const POS_MAX_QUANTITY_PER_ITEM = 999;
export const CURRENCY = "VNĐ";
export const STORAGE_BUCKET_PRODUCT_IMAGES = "product-images";

// ── User-facing Status Messages ──
export const AI_OFFLINE_MESSAGE =
  "Máy chủ AI đang ngoại tuyến — Chuyển sang tra cứu danh mục";
export const NO_MATCH_MESSAGE =
  "Không tìm thấy sản phẩm khớp — Thử chụp lại hoặc tra thủ công";
