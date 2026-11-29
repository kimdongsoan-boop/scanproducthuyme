import {
  JPEG_QUALITY,
  MAX_IMAGE_EDGE_PX,
  MAX_SINGLE_IMAGE_BYTES,
  MAX_UPLOAD_BYTES,
} from "@/lib/constants";

export interface CompressImageOptions {
  /** Maximum longest edge in pixels. Defaults to MAX_IMAGE_EDGE_PX (800). */
  maxEdgePx?: number;
  /** Initial JPEG quality between 0 and 1. Defaults to JPEG_QUALITY (0.8). */
  quality?: number;
  /** Target max single file size in bytes. Defaults to MAX_SINGLE_IMAGE_BYTES (500KB). */
  targetMaxBytes?: number;
  /** Output file basename without extension. */
  fileNamePrefix?: string;
}

export interface CompressedImageResult {
  file: File;
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  sizeBytes: number;
  sizeKb: number;
  meanLuma: number;
  warnings: string[];
}

function loadImageElementFromUrl(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Không thể đọc dữ liệu hình ảnh từ thiết bị."));
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Trình duyệt không thể nén ảnh sang định dạng JPEG."));
          return;
        }
        resolve(blob);
      },
      "image/jpeg",
      quality
    );
  });
}

function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxEdgePx: number
): { width: number; height: number } {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdgePx) {
    return { width: Math.round(safeW), height: Math.round(safeH) };
  }
  const scale = maxEdgePx / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function estimateMeanLuma(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): number {
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    const stride = 16; // Sample every 4th pixel for ~0.2ms execution on 800px frames.
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += stride) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      count += 1;
    }
    return count > 0 ? Math.round(sum / count) : 128;
  } catch (err) {
    void err;
    return 128;
  }
}

async function encodeCanvasToResult(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  originalWidth: number,
  originalHeight: number,
  options: CompressImageOptions
): Promise<CompressedImageResult> {
  const initialQuality = options.quality ?? JPEG_QUALITY;
  const targetMaxBytes = options.targetMaxBytes ?? MAX_SINGLE_IMAGE_BYTES;
  const prefix = options.fileNamePrefix ?? "scan";
  const warnings: string[] = [];

  const meanLuma = estimateMeanLuma(ctx, canvas.width, canvas.height);
  if (meanLuma < 42) {
    warnings.push("Ảnh hơi tối — nên bật đèn flash hoặc chụp nơi đủ sáng.");
  }

  let blob = await canvasToJpegBlob(canvas, initialQuality);
  if (blob.size > targetMaxBytes && initialQuality > 0.65) {
    blob = await canvasToJpegBlob(canvas, 0.68);
  }
  if (blob.size > targetMaxBytes) {
    warnings.push(
      `Dung lượng ảnh còn ${Math.round(blob.size / 1024)}KB (khuyến nghị ≤ ${Math.round(
        targetMaxBytes / 1024
      )}KB).`
    );
  }

  const fileName = `${prefix}-${Date.now()}.jpg`;
  const file = new File([blob], fileName, {
    type: "image/jpeg",
    lastModified: Date.now(),
  });

  return {
    file,
    blob,
    width: canvas.width,
    height: canvas.height,
    originalWidth,
    originalHeight,
    sizeBytes: blob.size,
    sizeKb: Math.round((blob.size / 1024) * 10) / 10,
    meanLuma,
    warnings,
  };
}

/**
 * Resize and compress a File/Blob client-side via HTML5 Canvas (max 800px edge, JPEG 0.8)
 * before posting to /api/scan/* or /api/admin/onboarding/embed.
 */
export async function compressImageFile(
  input: File | Blob,
  options: CompressImageOptions = {}
): Promise<CompressedImageResult> {
  if (typeof document === "undefined") {
    throw new Error("compressImageFile chỉ khả dụng trong môi trường trình duyệt.");
  }

  const maxEdgePx = options.maxEdgePx ?? MAX_IMAGE_EDGE_PX;
  const objectUrl = URL.createObjectURL(input);

  try {
    const img = await loadImageElementFromUrl(objectUrl);
    const originalWidth = img.naturalWidth || img.width;
    const originalHeight = img.naturalHeight || img.height;
    if (originalWidth <= 0 || originalHeight <= 0) {
      throw new Error("Kích thước ảnh không hợp lệ.");
    }

    const { width, height } = computeScaledDimensions(
      originalWidth,
      originalHeight,
      maxEdgePx
    );

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Không thể khởi tạo HTML5 Canvas 2D context.");
    }

    ctx.drawImage(img, 0, 0, width, height);

    const baseName =
      input instanceof File
        ? input.name.replace(/\.[^/.]+$/, "").slice(0, 32) || "scan"
        : "scan";

    return await encodeCanvasToResult(canvas, ctx, originalWidth, originalHeight, {
      ...options,
      fileNamePrefix: options.fileNamePrefix ?? baseName,
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Capture the current frame of an HTMLVideoElement onto an HTML5 Canvas,
 * resize to max 800px on the longest edge, and encode to JPEG 0.8.
 */
export async function captureVideoFrame(
  video: HTMLVideoElement,
  options: CompressImageOptions = {}
): Promise<CompressedImageResult> {
  if (typeof document === "undefined") {
    throw new Error("captureVideoFrame chỉ khả dụng trong môi trường trình duyệt.");
  }

  const originalWidth = video.videoWidth;
  const originalHeight = video.videoHeight;
  if (originalWidth <= 0 || originalHeight <= 0 || video.readyState < 2) {
    throw new Error("Luồng camera chưa sẵn sàng để chụp ảnh.");
  }

  const maxEdgePx = options.maxEdgePx ?? MAX_IMAGE_EDGE_PX;
  const { width, height } = computeScaledDimensions(
    originalWidth,
    originalHeight,
    maxEdgePx
  );

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Không thể khởi tạo HTML5 Canvas 2D context.");
  }

  ctx.drawImage(video, 0, 0, width, height);

  return encodeCanvasToResult(canvas, ctx, originalWidth, originalHeight, {
    ...options,
    fileNamePrefix: options.fileNamePrefix ?? "cam-frame",
  });
}

/** Verify combined multipart payload stays comfortably under Vercel's 4.5MB limit. */
export function validateTotalPayloadBytes(files: readonly File[]): {
  ok: boolean;
  totalBytes: number;
  limitBytes: number;
} {
  const totalBytes = files.reduce((acc, file) => acc + file.size, 0);
  return {
    ok: totalBytes <= MAX_UPLOAD_BYTES,
    totalBytes,
    limitBytes: MAX_UPLOAD_BYTES,
  };
}
