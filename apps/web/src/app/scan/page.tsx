"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Grid2x2,
  Layers,
  Loader2,
  PackageSearch,
  Scan,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CameraViewport } from "@/components/scan/CameraViewport";
import {
  MultiViewTray,
  type CapturedTrayFrame,
} from "@/components/scan/MultiViewTray";
import { ScanResultSheet } from "@/components/scan/ScanResultSheet";
import {
  AI_OFFLINE_MESSAGE,
  SINGLE_SCAN_MAX_FRAMES,
} from "@/lib/constants";
import {
  validateTotalPayloadBytes,
  type CompressedImageResult,
} from "@/lib/media/compress-image";
import { cn } from "@/lib/utils";
import { usePosStore } from "@/store/pos-store";
import type {
  AiErrorCode,
  AiErrorResponse,
  MultiScanApiResponse,
  SingleScanApiResponse,
} from "@/types/ai";

type ActiveScanMode = "single" | "multi";

interface ScanBannerError {
  code: AiErrorCode | "EMPTY_TABLE" | "NETWORK_ERROR";
  message: string;
  isOffline: boolean;
}

function extractArucoCountText(details?: Record<string, unknown>): string {
  if (!details) return "";
  const foundCount = details.aruco_markers_found;
  if (typeof foundCount === "number" && Number.isFinite(foundCount)) {
    return ` (mới thấy ${foundCount}/4 góc)`;
  }
  const detectedIds = details.detected_marker_ids;
  if (Array.isArray(detectedIds)) {
    return ` (mới thấy ${detectedIds.length}/4 góc)`;
  }
  return "";
}

function mapAiErrorToBanner(
  payload: Partial<AiErrorResponse> | null,
  status: number
): ScanBannerError {
  const code = payload?.error_code ?? payload?.error?.code;
  const details = payload?.error?.details;

  if (code === "BLURRY_IMAGE") {
    return {
      code: "BLURRY_IMAGE",
      message:
        "Ảnh bị rung/mờ, vui lòng giữ chắc tay cách 15–20 cm và chụp lại.",
      isOffline: false,
    };
  }

  if (code === "ARUCO_NOT_FOUND") {
    const countSuffix = extractArucoCountText(details);
    return {
      code: "ARUCO_NOT_FOUND",
      message: `Chưa thấy đủ 4 mã góc ArUco A4${countSuffix} — Đưa camera song song mặt bàn hoặc tắt chế độ ArUco.`,
      isOffline: false,
    };
  }

  if (code === "PAYLOAD_TOO_LARGE" || status === 413) {
    return {
      code: "PAYLOAD_TOO_LARGE",
      message:
        "Dung lượng ảnh vượt quá 4MB, vui lòng giảm bớt số góc chụp.",
      isOffline: false,
    };
  }

  if (code === "AI_OFFLINE" || status === 503 || status === 504) {
    return {
      code: "AI_OFFLINE",
      message: AI_OFFLINE_MESSAGE,
      isOffline: true,
    };
  }

  return {
    code: code ?? "INTERNAL_ERROR",
    message:
      payload?.message ||
      payload?.error?.message ||
      "Có lỗi khi xử lý ảnh quét AI. Vui lòng thử lại.",
    isOffline: false,
  };
}

export default function ScanPage() {
  const router = useRouter();
  const loadMultiScanResult = usePosStore((s) => s.loadMultiScanResult);

  const [scanMode, setScanMode] = useState<ActiveScanMode>("single");
  const [arucoEnabled, setArucoEnabled] = useState(true);
  const [frames, setFrames] = useState<CapturedTrayFrame[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [bannerError, setBannerError] = useState<ScanBannerError | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [singleResult, setSingleResult] =
    useState<SingleScanApiResponse | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  // Track every allocated blob URL so unmount always revokes remaining previews.
  const activePreviewUrlsRef = useRef<Set<string>>(new Set());

  const revokeUrls = useCallback((urls: readonly string[]) => {
    for (const url of urls) {
      URL.revokeObjectURL(url);
      activePreviewUrlsRef.current.delete(url);
    }
  }, []);

  useEffect(() => {
    const urlsSet = activePreviewUrlsRef.current;
    return () => {
      urlsSet.forEach((url) => URL.revokeObjectURL(url));
      urlsSet.clear();
    };
  }, []);

  const appendTrayFiles = useCallback(
    (incomingItems: Array<{ file: File; sizeKb?: number }>) => {
      if (incomingItems.length === 0) return;

      setBannerError(null);
      setNoticeText(null);

      setFrames((prev) => {
        const remainingSlots = SINGLE_SCAN_MAX_FRAMES - prev.length;
        if (remainingSlots <= 0) {
          setNoticeText(
            `Đã đạt tối đa ${SINGLE_SCAN_MAX_FRAMES} góc chụp — hãy quét ngay hoặc xóa bớt góc cũ.`
          );
          return prev;
        }

        const acceptedSlice = incomingItems.slice(0, remainingSlots);
        if (incomingItems.length > remainingSlots) {
          setNoticeText(
            `Chỉ giữ tối đa ${SINGLE_SCAN_MAX_FRAMES} góc chụp cho mỗi lần quét đơn.`
          );
        }

        const nextFrames: CapturedTrayFrame[] = acceptedSlice.map(
          (entry, idx) => {
            const previewUrl = URL.createObjectURL(entry.file);
            activePreviewUrlsRef.current.add(previewUrl);
            const sizeKb =
              entry.sizeKb ??
              Math.round((entry.file.size / 1024) * 10) / 10;

            return {
              id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
              file: entry.file,
              previewUrl,
              sizeKb,
            };
          }
        );

        return [...prev, ...nextFrames];
      });
    },
    []
  );

  const handleRemoveFrame = useCallback(
    (id: string) => {
      setFrames((prev) => {
        const target = prev.find((f) => f.id === id);
        if (target) {
          revokeUrls([target.previewUrl]);
        }
        return prev.filter((f) => f.id !== id);
      });
      setNoticeText(null);
    },
    [revokeUrls]
  );

  const handleClearFrames = useCallback(() => {
    setFrames((prev) => {
      revokeUrls(prev.map((f) => f.previewUrl));
      return [];
    });
    setNoticeText(null);
    setBannerError(null);
  }, [revokeUrls]);

  const submitSingleScan = async () => {
    if (frames.length === 0 || isScanning) return;

    const files = frames.map((f) => f.file);
    const sizeCheck = validateTotalPayloadBytes(files);
    if (!sizeCheck.ok) {
      setBannerError({
        code: "PAYLOAD_TOO_LARGE",
        message:
          "Dung lượng ảnh vượt quá 4MB, vui lòng giảm bớt số góc chụp.",
        isOffline: false,
      });
      return;
    }

    setIsScanning(true);
    setBannerError(null);
    setNoticeText(null);

    try {
      const formData = new FormData();
      for (const file of files) {
        formData.append("images", file, file.name);
      }

      const res = await fetch("/api/scan/single", {
        method: "POST",
        body: formData,
      });

      const payload = (await res.json().catch(() => null)) as
        | SingleScanApiResponse
        | AiErrorResponse
        | null;

      if (!res.ok || !payload || !payload.success) {
        setBannerError(
          mapAiErrorToBanner(payload as Partial<AiErrorResponse> | null, res.status)
        );
        return;
      }

      setSingleResult(payload);
      setIsSheetOpen(true);
    } catch (err) {
      console.error("Single scan request failed:", err);
      setBannerError({
        code: "AI_OFFLINE",
        message: AI_OFFLINE_MESSAGE,
        isOffline: true,
      });
    } finally {
      setIsScanning(false);
    }
  };

  const submitMultiScan = useCallback(
    async (file: File) => {
      if (isScanning) return;

      const sizeCheck = validateTotalPayloadBytes([file]);
      if (!sizeCheck.ok) {
        setBannerError({
          code: "PAYLOAD_TOO_LARGE",
          message:
            "Dung lượng ảnh vượt quá 4MB, vui lòng chụp lại ảnh nhỏ hơn.",
          isOffline: false,
        });
        return;
      }

      setIsScanning(true);
      setBannerError(null);
      setNoticeText(null);

      try {
        const formData = new FormData();
        formData.append("image", file, file.name);
        formData.append("use_aruco", arucoEnabled ? "true" : "false");

        const res = await fetch("/api/scan/multi", {
          method: "POST",
          body: formData,
        });

        const payload = (await res.json().catch(() => null)) as
          | MultiScanApiResponse
          | AiErrorResponse
          | null;

        if (!res.ok || !payload || !payload.success) {
          setBannerError(
            mapAiErrorToBanner(
              payload as Partial<AiErrorResponse> | null,
              res.status
            )
          );
          return;
        }

        if (payload.detections.length === 0) {
          setBannerError({
            code: "EMPTY_TABLE",
            message:
              "Không phát hiện linh kiện nào trên vùng quét — Thử đặt tách rời trên nền tương phản.",
            isOffline: false,
          });
          return;
        }

        loadMultiScanResult(payload, { mode: "replace" });
        router.push("/pos");
      } catch (err) {
        console.error("Multi-table scan request failed:", err);
        setBannerError({
          code: "AI_OFFLINE",
          message: AI_OFFLINE_MESSAGE,
          isOffline: true,
        });
      } finally {
        setIsScanning(false);
      }
    },
    [arucoEnabled, isScanning, loadMultiScanResult, router]
  );

  const handleCaptureFromCamera = useCallback(
    (result: CompressedImageResult) => {
      if (scanMode === "single") {
        appendTrayFiles([{ file: result.file, sizeKb: result.sizeKb }]);
      } else {
        void submitMultiScan(result.file);
      }
    },
    [appendTrayFiles, scanMode, submitMultiScan]
  );

  const handlePickFromGallery = useCallback(
    (files: File[], compressedResults?: CompressedImageResult[]) => {
      if (files.length === 0) return;

      if (scanMode === "single") {
        const items = files.map((file, idx) => ({
          file,
          sizeKb: compressedResults?.[idx]?.sizeKb,
        }));
        appendTrayFiles(items);
      } else {
        void submitMultiScan(files[0]);
      }
    },
    [appendTrayFiles, scanMode, submitMultiScan]
  );

  const handleSwitchMode = (nextMode: ActiveScanMode) => {
    if (isScanning || nextMode === scanMode) return;
    setScanMode(nextMode);
    setBannerError(null);
    setNoticeText(null);
  };

  const handleScanNext = () => {
    setIsSheetOpen(false);
    setSingleResult(null);
    handleClearFrames();
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3.5 px-3 py-3 sm:px-5 sm:py-5">
      {/* Top Mode Switcher */}
      <div
        role="tablist"
        aria-label="Chế độ quét Camera AI"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={scanMode === "single"}
          onClick={() => handleSwitchMode("single")}
          disabled={isScanning}
          className={cn(
            "flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition-colors sm:text-sm",
            scanMode === "single"
              ? "bg-slate-900 text-amber-400 shadow-xs"
              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          )}
        >
          <Scan className="h-4 w-4 shrink-0" />
          <span className="truncate">Quét đơn đa góc</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={scanMode === "multi"}
          onClick={() => handleSwitchMode("multi")}
          disabled={isScanning}
          className={cn(
            "flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition-colors sm:text-sm",
            scanMode === "multi"
              ? "bg-slate-900 text-amber-400 shadow-xs"
              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          )}
        >
          <Grid2x2 className="h-4 w-4 shrink-0" />
          <span className="truncate">Quét bàn nhiều món</span>
        </button>
      </div>

      {/* Standardized Error / AI Offline Banner */}
      {bannerError ? (
        <div
          role="alert"
          className={cn(
            "rounded-2xl border p-3.5 shadow-xs",
            bannerError.isOffline
              ? "border-orange-300 bg-orange-50 text-orange-950"
              : "border-rose-300 bg-rose-50 text-rose-950"
          )}
        >
          <div className="flex items-start gap-3">
            {bannerError.isOffline ? (
              <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-orange-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            )}

            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-bold leading-snug">
                {bannerError.message}
              </p>

              {bannerError.isOffline ? (
                <Link
                  href="/catalog?offline=1"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-orange-500"
                >
                  <PackageSearch className="h-4 w-4" />
                  <span>Mở danh mục thủ công</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : null}

              {bannerError.code === "ARUCO_NOT_FOUND" && scanMode === "multi" ? (
                <button
                  type="button"
                  onClick={() => {
                    setArucoEnabled(false);
                    setBannerError(null);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-amber-50"
                >
                  <Layers className="h-3.5 w-3.5 text-amber-600" />
                  <span>Tắt chế độ ArUco &amp; chụp lại</span>
                </button>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Ẩn thông báo lỗi"
              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Non-blocking Notice */}
      {noticeText ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          <span>{noticeText}</span>
          <button
            type="button"
            onClick={() => setNoticeText(null)}
            aria-label="Đóng thông báo"
            className="p-1 text-amber-700 hover:text-amber-950"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Shared Camera Viewport */}
      <div className="relative">
        <CameraViewport
          mode={scanMode}
          arucoEnabled={arucoEnabled}
          onToggleAruco={(next) => {
            setArucoEnabled(next);
            setBannerError(null);
          }}
          onCaptureFile={handleCaptureFromCamera}
          onPickFiles={handlePickFromGallery}
          allowMultiplePick={scanMode === "single"}
          isBusy={isScanning}
          disabledCapture={
            scanMode === "single" && frames.length >= SINGLE_SCAN_MAX_FRAMES
          }
          captureLabel={
            scanMode === "multi"
              ? "Chụp & quét bàn"
              : frames.length >= SINGLE_SCAN_MAX_FRAMES
                ? "Đã đủ 4 góc"
                : `Chụp góc ${frames.length + 1}`
          }
          badgeText={
            scanMode === "single"
              ? `${frames.length}/${SINGLE_SCAN_MAX_FRAMES}`
              : arucoEnabled
                ? "A4 ArUco"
                : "Thường"
          }
        />

        {/* Processing Overlay for Multi-Table Scan */}
        {scanMode === "multi" && isScanning ? (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl bg-slate-950/75 p-4 text-center text-white backdrop-blur-xs">
            <Loader2 className="h-9 w-9 animate-spin text-amber-400" />
            <p className="text-sm font-bold">
              Đang căn phẳng mặt bàn &amp; nhận diện linh kiện...
            </p>
            <p className="text-xs text-slate-300">
              Hệ thống sẽ tự chuyển sang bảng tính tiền POS ngay khi xong.
            </p>
          </div>
        ) : null}
      </div>

      {/* Multi-view Tray (Single mode) vs Table Guidance Card (Multi mode) */}
      {scanMode === "single" ? (
        <MultiViewTray
          frames={frames}
          onRemoveFrame={handleRemoveFrame}
          onClearFrames={handleClearFrames}
          onScan={() => void submitSingleScan()}
          isScanning={isScanning}
        />
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900">
                Quét đồng loạt nhiều món trên khay A4
              </h2>
              <p className="text-xs leading-relaxed text-slate-600">
                Đặt linh kiện tách rời nhau (không chạm viền). Bấm nút chụp hoặc
                chọn 1 ảnh mặt bàn để AI đếm số lượng, đo mm (khi bật thảm ArUco)
                và mở thẳng bảng POS.
              </p>
            </div>
            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <PackageSearch className="h-3.5 w-3.5" />
              <span>Tra tay</span>
            </Link>
          </div>
        </section>
      )}

      {/* Single Scan Result Bottom Sheet */}
      <ScanResultSheet
        isOpen={isSheetOpen}
        scanResult={singleResult}
        onClose={() => setIsSheetOpen(false)}
        onScanNext={handleScanNext}
        onGoToPos={() => {
          setIsSheetOpen(false);
          router.push("/pos");
        }}
      />
    </div>
  );
}
