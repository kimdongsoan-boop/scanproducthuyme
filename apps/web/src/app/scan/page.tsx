"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Grid2x2,
  Layers,
  PackageSearch,
  ReceiptText,
  RotateCcw,
  Scan,
  WifiOff,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CameraViewport } from "@/components/scan/CameraViewport";
import {
  MultiViewTray,
  type CapturedTrayFrame,
} from "@/components/scan/MultiViewTray";
import { ScanResultSheet } from "@/components/scan/ScanResultSheet";
import {
  AI_OFFLINE_MESSAGE,
  AI_PROXY_TIMEOUT_MS,
  SINGLE_SCAN_MAX_FRAMES,
} from "@/lib/constants";
import {
  validateTotalPayloadBytes,
  type CompressedImageResult,
} from "@/lib/media/compress-image";
import { cn } from "@/lib/utils";
import { calculateCartTotals, usePosStore } from "@/store/pos-store";
import type {
  AiErrorCode,
  AiErrorResponse,
  MultiScanApiResponse,
  SingleScanApiResponse,
} from "@/types/ai";

type ActiveScanMode = "single" | "multi";
type AiStatusKind = "checking" | "online" | "warming" | "offline";

const CLIENT_SCAN_TIMEOUT_MS = AI_PROXY_TIMEOUT_MS + 500;
const HEALTH_POLL_INTERVAL_MS = 30_000;
const emptySubscribe = () => () => {};

interface ScanBannerError {
  code: AiErrorCode | "EMPTY_TABLE" | "NETWORK_ERROR" | "TIMEOUT_ERROR";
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
  const posItems = usePosStore((s) => s.items);
  const posDiscount = usePosStore((s) => s.discount);
  const hydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const posTotals = hydrated
    ? calculateCartTotals(posItems, posDiscount)
    : { lineCount: 0, itemCount: 0, subtotal: 0, discountApplied: 0, grandTotal: 0 };

  const [scanMode, setScanMode] = useState<ActiveScanMode>("single");
  const [arucoEnabled, setArucoEnabled] = useState(true);
  const [frames, setFrames] = useState<CapturedTrayFrame[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatusKind>("checking");
  const [bannerError, setBannerError] = useState<ScanBannerError | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [singleResult, setSingleResult] =
    useState<SingleScanApiResponse | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  // Track every allocated blob URL so unmount always revokes remaining previews.
  const activePreviewUrlsRef = useRef<Set<string>>(new Set());
  const lastMultiFileRef = useRef<File | null>(null);

  useEffect(() => {
    let active = true;
    let inFlight: AbortController | null = null;

    const checkAiHealth = async () => {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;

      try {
        const res = await fetch("/api/health/ai", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          if (active) setAiStatus("offline");
          return;
        }
        const data = (await res.json()) as {
          online?: boolean;
          models_loaded?: boolean;
          models_detail?: { dinov2?: boolean; fastsam?: boolean };
        };
        if (!active) return;

        if (!data.online) {
          setAiStatus("offline");
        } else if (data.models_loaded || data.models_detail?.dinov2) {
          setAiStatus("online");
        } else {
          setAiStatus("warming");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (active) setAiStatus("offline");
      }
    };

    void checkAiHealth();
    const timer = window.setInterval(() => {
      void checkAiHealth();
    }, HEALTH_POLL_INTERVAL_MS);

    return () => {
      active = false;
      inFlight?.abort();
      window.clearInterval(timer);
    };
  }, []);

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

  const submitSingleScan = useCallback(async () => {
    if (frames.length === 0 || isScanning || isCompressing) return;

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

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, CLIENT_SCAN_TIMEOUT_MS);

    try {
      const formData = new FormData();
      for (const file of files) {
        formData.append("images", file, file.name);
      }

      const res = await fetch("/api/scan/single", {
        method: "POST",
        body: formData,
        signal: controller.signal,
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
      if (err instanceof DOMException && err.name === "AbortError") {
        setBannerError({
          code: "TIMEOUT_ERROR",
          message:
            "Chờ phản hồi AI quá 8 giây — Vui lòng thử lại hoặc tra cứu danh mục.",
          isOffline: true,
        });
        return;
      }
      console.error("Single scan request failed:", err);
      setBannerError({
        code: "NETWORK_ERROR",
        message: AI_OFFLINE_MESSAGE,
        isOffline: true,
      });
    } finally {
      window.clearTimeout(timeoutId);
      setIsScanning(false);
    }
  }, [frames, isCompressing, isScanning]);

  const submitMultiScan = useCallback(
    async (file: File) => {
      if (isScanning || isCompressing) return;

      lastMultiFileRef.current = file;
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

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => {
        controller.abort();
      }, CLIENT_SCAN_TIMEOUT_MS);

      try {
        const formData = new FormData();
        formData.append("image", file, file.name);
        formData.append("use_aruco", arucoEnabled ? "true" : "false");

        const res = await fetch("/api/scan/multi", {
          method: "POST",
          body: formData,
          signal: controller.signal,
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

        lastMultiFileRef.current = null;
        loadMultiScanResult(payload, { mode: "replace" });
        router.push("/pos");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setBannerError({
            code: "TIMEOUT_ERROR",
            message:
              "Chờ phản hồi AI quá 8 giây — Vui lòng thử lại hoặc tra cứu danh mục.",
            isOffline: true,
          });
          return;
        }
        console.error("Multi-table scan request failed:", err);
        setBannerError({
          code: "NETWORK_ERROR",
          message: AI_OFFLINE_MESSAGE,
          isOffline: true,
        });
      } finally {
        window.clearTimeout(timeoutId);
        setIsScanning(false);
      }
    },
    [arucoEnabled, isCompressing, isScanning, loadMultiScanResult, router]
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
    if (isScanning || isCompressing || nextMode === scanMode) return;
    setScanMode(nextMode);
    setBannerError(null);
    setNoticeText(null);
    lastMultiFileRef.current = null;
  };

  const handleScanNext = () => {
    setIsSheetOpen(false);
    setSingleResult(null);
    handleClearFrames();
  };

  const handleRetryScan = () => {
    if (isScanning || isCompressing) return;
    if (scanMode === "single" && frames.length > 0) {
      void submitSingleScan();
      return;
    }
    if (scanMode === "multi" && lastMultiFileRef.current) {
      void submitMultiScan(lastMultiFileRef.current);
      return;
    }
    setBannerError(null);
  };

  const isBusy = isCompressing || isScanning;
  const activeStatusText = isCompressing
    ? "Đang nén ảnh..."
    : isScanning
      ? "Đang nhận diện..."
      : null;

  const aiDotClass: Record<AiStatusKind, string> = {
    checking: "bg-slate-400",
    online: "bg-emerald-400",
    warming: "bg-amber-400 animate-pulse",
    offline: "bg-rose-400",
  };

  const aiLabelText: Record<AiStatusKind, string> = {
    checking: "Kiểm tra AI",
    online: "AI Sẵn sàng",
    warming: "Đang nạp AI",
    offline: "AI Ngoại tuyến",
  };

  const mobileOverlayAlert = bannerError ? (
    <div
      role="alert"
      className={cn(
        "rounded-2xl border p-3.5 shadow-xl backdrop-blur-md",
        bannerError.isOffline
          ? "border-amber-500/50 bg-[#121418]/95 text-slate-100"
          : "border-rose-500/50 bg-[#121418]/95 text-slate-100"
      )}
    >
      <div className="flex items-start gap-2.5">
        {bannerError.isOffline ? (
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        ) : (
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
        )}
        <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-white">
          {bannerError.message}
        </p>
        <button
          type="button"
          onClick={() => setBannerError(null)}
          aria-label="Đóng thông báo"
          className="flex min-h-[44px] min-w-[44px] -mt-1.5 -mr-1.5 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-transform active:scale-95 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {bannerError.code === "ARUCO_NOT_FOUND" && scanMode === "multi" ? (
        <button
          type="button"
          onClick={() => {
            setArucoEnabled(false);
            setBannerError(null);
          }}
          className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/60 bg-amber-500/15 px-3 text-xs font-bold text-amber-300 transition-transform active:scale-95"
        >
          <Layers className="h-4 w-4" />
          <span>Tắt chế độ ArUco &amp; chụp lại</span>
        </button>
      ) : null}

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={handleRetryScan}
          className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-bold text-slate-950 transition-transform active:scale-95"
        >
          <RotateCcw className="h-4 w-4 shrink-0" />
          <span>Thử lại</span>
        </button>
        <Link
          href={bannerError.isOffline ? "/catalog?offline=1" : "/catalog"}
          className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-[#0B0C0E] px-3 text-xs font-bold text-white transition-transform active:scale-95"
        >
          <PackageSearch className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="truncate">Tra cứu thủ công</span>
        </Link>
      </div>
    </div>
  ) : noticeText ? (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-[#121418]/95 px-3 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-sm">
      <span>{noticeText}</span>
      <button
        type="button"
        onClick={() => setNoticeText(null)}
        aria-label="Đóng gợi ý"
        className="flex min-h-[44px] min-w-[44px] -my-2 -mr-2 shrink-0 items-center justify-center text-amber-300 transition-transform active:scale-95"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  ) : null;

  return (
    <div className="fixed inset-0 z-[45] flex h-[100dvh] flex-col overflow-hidden bg-[#0B0C0E] text-slate-100 md:static md:z-auto md:mx-auto md:block md:h-auto md:w-full md:max-w-3xl md:space-y-3.5 md:overflow-visible md:bg-transparent md:px-5 md:py-5 md:text-slate-900">
      {/* Mobile Compact Top Bar (AI Status + Catalog + POS Badge + Mode Switcher) */}
      <header className="shrink-0 border-b border-white/10 bg-[#121418] px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 bg-[#0B0C0E] px-2.5 text-xs font-semibold text-slate-200">
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", aiDotClass[aiStatus])} />
            <span className="truncate">{aiLabelText[aiStatus]}</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/catalog"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B0C0E] px-3 text-xs font-semibold text-slate-100 transition-transform active:scale-95"
            >
              <PackageSearch className="h-4 w-4 text-slate-300" />
              <span>Danh mục</span>
            </Link>

            <Link
              href="/pos"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-bold text-amber-300 transition-transform active:scale-95"
            >
              <ReceiptText className="h-4 w-4 shrink-0" />
              <span>POS</span>
              <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[11px] font-extrabold text-slate-950 tabular-nums">
                {posTotals.itemCount > 99 ? "99+" : posTotals.itemCount}
              </span>
            </Link>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Chế độ quét Camera AI"
          className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#0B0C0E] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scanMode === "single"}
            onClick={() => handleSwitchMode("single")}
            disabled={isBusy}
            className={cn(
              "flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-transform active:scale-95",
              scanMode === "single"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300"
            )}
          >
            <Scan className="h-4 w-4 shrink-0" />
            <span>Quét đơn</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={scanMode === "multi"}
            onClick={() => handleSwitchMode("multi")}
            disabled={isBusy}
            className={cn(
              "flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-transform active:scale-95",
              scanMode === "multi"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300"
            )}
          >
            <Grid2x2 className="h-4 w-4 shrink-0" />
            <span>Quét bàn</span>
          </button>
        </div>
      </header>

      {/* Desktop Mode Switcher (preserved md:/lg:) */}
      <div
        role="tablist"
        aria-label="Chế độ quét Camera AI"
        className="hidden grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs md:grid"
      >
        <button
          type="button"
          role="tab"
          aria-selected={scanMode === "single"}
          onClick={() => handleSwitchMode("single")}
          disabled={isBusy}
          className={cn(
            "flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition-colors active:scale-95",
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
          disabled={isBusy}
          className={cn(
            "flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition-colors active:scale-95",
            scanMode === "multi"
              ? "bg-slate-900 text-amber-400 shadow-xs"
              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          )}
        >
          <Grid2x2 className="h-4 w-4 shrink-0" />
          <span className="truncate">Quét bàn nhiều món</span>
        </button>
      </div>

      {/* Desktop Error / AI Offline Banner */}
      {bannerError ? (
        <div
          role="alert"
          className={cn(
            "hidden rounded-2xl border p-3.5 shadow-xs md:block",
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

            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="text-sm font-bold leading-snug">
                {bannerError.message}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetryScan}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-xs transition-all hover:bg-amber-400 active:scale-95"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Thử lại</span>
                </button>

                <Link
                  href={bannerError.isOffline ? "/catalog?offline=1" : "/catalog"}
                  className={cn(
                    "inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold shadow-xs transition-all active:scale-95",
                    bannerError.isOffline
                      ? "bg-orange-600 text-white hover:bg-orange-500"
                      : "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"
                  )}
                >
                  <PackageSearch className="h-4 w-4" />
                  <span>Tra cứu thủ công (/catalog)</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>

                {bannerError.code === "ARUCO_NOT_FOUND" && scanMode === "multi" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setArucoEnabled(false);
                      setBannerError(null);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-amber-50 active:scale-95"
                  >
                    <Layers className="h-3.5 w-3.5 text-amber-600" />
                    <span>Tắt chế độ ArUco &amp; chụp lại</span>
                  </button>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Ẩn thông báo lỗi"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Desktop Non-blocking Notice */}
      {noticeText ? (
        <div className="hidden items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 md:flex">
          <span>{noticeText}</span>
          <button
            type="button"
            onClick={() => setNoticeText(null)}
            aria-label="Đóng thông báo"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-amber-700 hover:text-amber-950"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Shared Camera Viewport (Mobile 100dvh Operate Studio + Desktop Card) */}
      <CameraViewport
        immersiveMobile
        mode={scanMode}
        arucoEnabled={arucoEnabled}
        onToggleAruco={(next) => {
          setArucoEnabled(next);
          setBannerError(null);
        }}
        onCaptureFile={handleCaptureFromCamera}
        onPickFiles={handlePickFromGallery}
        onProcessingChange={setIsCompressing}
        allowMultiplePick={scanMode === "single"}
        isBusy={isScanning}
        statusText={activeStatusText}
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
        overlayAlert={mobileOverlayAlert}
        mobileTraySlot={
          scanMode === "single" ? (
            <MultiViewTray
              variant="compact-strip"
              frames={frames}
              onRemoveFrame={handleRemoveFrame}
              onClearFrames={handleClearFrames}
              onScan={() => void submitSingleScan()}
              isScanning={isBusy}
            />
          ) : null
        }
        mobileConfirmAction={
          scanMode === "single"
            ? {
                label: "Quét AI",
                count: frames.length,
                disabled: frames.length === 0 || isBusy,
                isBusy: isScanning,
                busyLabel: "Đang quét",
                onClick: () => void submitSingleScan(),
              }
            : undefined
        }
      />

      {/* Desktop Multi-view Tray / Table Guidance Card */}
      <div className="hidden md:block">
        {scanMode === "single" ? (
          <MultiViewTray
            variant="card"
            frames={frames}
            onRemoveFrame={handleRemoveFrame}
            onClearFrames={handleClearFrames}
            onScan={() => void submitSingleScan()}
            isScanning={isBusy}
          />
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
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
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <PackageSearch className="h-3.5 w-3.5" />
                <span>Tra tay</span>
              </Link>
            </div>
          </section>
        )}
      </div>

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
