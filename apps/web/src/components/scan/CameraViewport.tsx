"use client";

import {
  Camera,
  ImagePlus,
  Loader2,
  RefreshCw,
  SwitchCamera,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  captureVideoFrame,
  compressImageFile,
  type CompressedImageResult,
} from "@/lib/media/compress-image";
import { cn } from "@/lib/utils";

export type CameraViewportMode = "single" | "multi" | "onboarding";

export interface CameraViewportProps {
  mode: CameraViewportMode;
  guideLabel?: string;
  arucoEnabled?: boolean;
  onToggleAruco?: (enabled: boolean) => void;
  onCaptureFile: (result: CompressedImageResult) => void;
  onPickFiles: (
    files: File[],
    compressedResults?: CompressedImageResult[]
  ) => void;
  allowMultiplePick?: boolean;
  isBusy?: boolean;
  captureLabel?: string;
  disabledCapture?: boolean;
  badgeText?: string;
}

type CameraStatus = "starting" | "ready" | "error";

export function CameraViewport({
  mode,
  guideLabel,
  arucoEnabled = true,
  onToggleAruco,
  onCaptureFile,
  onPickFiles,
  allowMultiplePick = mode !== "multi",
  isBusy = false,
  captureLabel,
  disabledCapture = false,
  badgeText,
}: CameraViewportProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  const [facingMode, setFacingMode] = useState<"environment" | "user">(
    "environment"
  );
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("starting");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isProcessingFrame, setIsProcessingFrame] = useState(false);
  const [isFlashing, setIsFlashing] = useState(false);
  const [warningText, setWarningText] = useState<string | null>(null);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (targetFacing: "environment" | "user") => {
      const reqId = ++requestSeqRef.current;
      stopCameraTracks();

      if (mountedRef.current) {
        setCameraStatus("starting");
        setCameraError(null);
      }

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        if (mountedRef.current && reqId === requestSeqRef.current) {
          setCameraStatus("error");
          setCameraError(
            "Không thể truy cập camera trực tiếp (cần kết nối HTTPS hoặc cấp quyền). Bạn vẫn có thể chọn ảnh từ thư viện bên dưới."
          );
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        // Prevent hardware camera lock leak if unmounted or restarted before resolve.
        if (!mountedRef.current || reqId !== requestSeqRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraStatus("ready");
      } catch (err) {
        if (!mountedRef.current || reqId !== requestSeqRef.current) {
          return;
        }
        const message =
          err instanceof DOMException &&
          (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")
            ? "Bạn đã từ chối quyền Camera. Hãy bật quyền trong cài đặt trình duyệt hoặc chọn ảnh từ thư viện."
            : err instanceof DOMException &&
                (err.name === "NotFoundError" || err.name === "DevicesNotFoundError")
              ? "Không tìm thấy thiết bị camera khả dụng. Hãy chọn ảnh từ thư viện để tiếp tục."
              : "Không thể khởi động camera lúc này. Thử mở lại camera hoặc chọn ảnh từ thư viện.";

        setCameraStatus("error");
        setCameraError(message);
      }
    },
    [stopCameraTracks]
  );

  useEffect(() => {
    mountedRef.current = true;
    const initTimer = window.setTimeout(() => {
      void startCamera(facingMode);
    }, 0);

    const handleVisibilityChange = () => {
      if (!mountedRef.current) return;
      if (document.hidden) {
        requestSeqRef.current += 1;
        stopCameraTracks();
      } else {
        void startCamera(facingMode);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(initTimer);
      requestSeqRef.current += 1;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopCameraTracks();
    };
  }, [facingMode, startCamera, stopCameraTracks]);

  const handleCapture = async () => {
    if (
      isBusy ||
      isProcessingFrame ||
      disabledCapture ||
      cameraStatus !== "ready" ||
      !videoRef.current
    ) {
      return;
    }

    setIsProcessingFrame(true);
    setWarningText(null);
    setIsFlashing(true);
    window.setTimeout(() => {
      if (mountedRef.current) {
        setIsFlashing(false);
      }
    }, 150);

    try {
      const compressed = await captureVideoFrame(videoRef.current, {
        fileNamePrefix: mode === "multi" ? "table" : mode,
      });
      if (compressed.warnings.length > 0) {
        setWarningText(compressed.warnings[0]);
      }
      onCaptureFile(compressed);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Không thể chụp khung hình từ camera.";
      setWarningText(msg);
    } finally {
      if (mountedRef.current) {
        setIsProcessingFrame(false);
      }
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }

    const pickedFiles = Array.from(fileList);
    event.target.value = "";

    setIsProcessingFrame(true);
    setWarningText(null);

    try {
      const compressedResults = await Promise.all(
        pickedFiles.map((file) =>
          compressImageFile(file, {
            fileNamePrefix: mode === "multi" ? "table" : mode,
          })
        )
      );
      const firstWarning = compressedResults.find(
        (res) => res.warnings.length > 0
      )?.warnings[0];
      if (firstWarning) {
        setWarningText(firstWarning);
      }
      onPickFiles(
        compressedResults.map((res) => res.file),
        compressedResults
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Không thể nén ảnh đã chọn.";
      setWarningText(msg);
    } finally {
      if (mountedRef.current) {
        setIsProcessingFrame(false);
      }
    }
  };

  const effectiveGuideLabel =
    guideLabel ??
    (mode === "multi"
      ? arucoEnabled
        ? "Gạt tách rời từng món, lấy đủ 4 mã góc ArUco"
        : "Gạt tách rời từng món trên nền tương phản"
      : "Giữ máy cách linh kiện 15–20 cm");

  const defaultCaptureText =
    captureLabel ??
    (mode === "multi" ? "Chụp & quét bàn" : "Chụp góc này");

  return (
    <section
      aria-label="Khung ngắm Camera AI"
      className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-lg"
    >
      {/* Hidden input supports both mobile gallery & desktop demo file upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple={allowMultiplePick}
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* Video Viewport */}
      <div
        className={cn(
          "relative w-full overflow-hidden bg-slate-950",
          mode === "multi" ? "aspect-[4/3] sm:aspect-[16/10]" : "aspect-[4/3] sm:aspect-[16/10]"
        )}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={cn(
            "h-full w-full object-cover transition-opacity duration-200",
            cameraStatus === "ready" ? "opacity-100" : "opacity-0",
            facingMode === "user" && "-scale-x-100"
          )}
        />

        {/* Shutter Flash Feedback */}
        {isFlashing ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 bg-white/70"
          />
        ) : null}

        {/* Top Overlay Status & ArUco Switch */}
        <div className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-slate-950/85 via-slate-950/45 to-transparent p-3">
          <div className="inline-flex max-w-[82%] items-center gap-2 rounded-full border border-white/15 bg-slate-950/75 px-3 py-1 text-xs font-medium text-slate-100 backdrop-blur-xs">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span className="truncate">{effectiveGuideLabel}</span>
          </div>

          {badgeText ? (
            <span className="rounded-full bg-amber-500 px-2.5 py-1 text-xs font-bold text-slate-950 shadow-xs tabular-nums">
              {badgeText}
            </span>
          ) : null}
        </div>

        {/* Guide Frame Overlay */}
        {cameraStatus === "ready" ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-5 sm:p-7"
          >
            {mode === "multi" ? (
              <div
                className={cn(
                  "relative h-full w-full max-w-[92%] rounded-xl border-2 border-dashed transition-colors",
                  arucoEnabled
                    ? "border-amber-400/80"
                    : "border-slate-200/70"
                )}
              >
                {/* 4 corner ArUco alignment markers */}
                <span
                  className={cn(
                    "absolute top-2 left-2 h-6 w-6 rounded-sm border-2",
                    arucoEnabled
                      ? "border-amber-400 bg-amber-400/20"
                      : "border-white/70"
                  )}
                />
                <span
                  className={cn(
                    "absolute top-2 right-2 h-6 w-6 rounded-sm border-2",
                    arucoEnabled
                      ? "border-amber-400 bg-amber-400/20"
                      : "border-white/70"
                  )}
                />
                <span
                  className={cn(
                    "absolute bottom-2 left-2 h-6 w-6 rounded-sm border-2",
                    arucoEnabled
                      ? "border-amber-400 bg-amber-400/20"
                      : "border-white/70"
                  )}
                />
                <span
                  className={cn(
                    "absolute right-2 bottom-2 h-6 w-6 rounded-sm border-2",
                    arucoEnabled
                      ? "border-amber-400 bg-amber-400/20"
                      : "border-white/70"
                  )}
                />
              </div>
            ) : (
              <div className="relative h-44 w-44 rounded-2xl border border-white/25 sm:h-52 sm:w-52">
                <span className="absolute -top-0.5 -left-0.5 h-6 w-6 rounded-tl-xl border-t-4 border-l-4 border-amber-400" />
                <span className="absolute -top-0.5 -right-0.5 h-6 w-6 rounded-tr-xl border-t-4 border-r-4 border-amber-400" />
                <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-xl border-b-4 border-l-4 border-amber-400" />
                <span className="absolute -right-0.5 -bottom-0.5 h-6 w-6 rounded-br-xl border-r-4 border-b-4 border-amber-400" />
                <span className="absolute top-1/2 left-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-400/80 bg-amber-400/25" />
              </div>
            )}
          </div>
        ) : null}

        {/* Camera Starting State */}
        {cameraStatus === "starting" ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-slate-950/90 text-slate-200">
            <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
            <p className="text-sm font-medium">Đang khởi động camera...</p>
          </div>
        ) : null}

        {/* Camera Fallback / Permission Error State */}
        {cameraStatus === "error" ? (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-900/95 p-5 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/20 text-amber-400">
              <Camera className="h-6 w-6" />
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-slate-200">
              {cameraError}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-700"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Thử mở lại Camera</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isBusy || isProcessingFrame}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Chọn ảnh từ thư viện</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* Multi Mode ArUco Toggle Overlay (bottom-left above controls) */}
        {mode === "multi" && onToggleAruco ? (
          <div className="absolute bottom-2.5 left-3 z-20">
            <button
              type="button"
              role="switch"
              aria-checked={arucoEnabled}
              onClick={() => onToggleAruco(!arucoEnabled)}
              className={cn(
                "inline-flex min-h-[38px] items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur-sm transition-colors",
                arucoEnabled
                  ? "border-amber-400/70 bg-amber-500/90 text-slate-950"
                  : "border-white/25 bg-slate-950/80 text-slate-200"
              )}
            >
              <span
                className={cn(
                  "inline-block h-2.5 w-2.5 rounded-full",
                  arucoEnabled ? "bg-slate-950" : "bg-slate-400"
                )}
              />
              <span>Đo mm bằng thảm ArUco: {arucoEnabled ? "Bật" : "Tắt"}</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Warning banner if dark frame / size warning */}
      {warningText ? (
        <div className="border-t border-amber-500/30 bg-amber-950/70 px-3 py-1.5 text-center text-xs font-medium text-amber-200">
          {warningText}
        </div>
      ) : null}

      {/* Bottom Camera Thumb Controls */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-950 px-4 py-3 text-slate-100">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isBusy || isProcessingFrame}
          className="flex min-h-[48px] min-w-[76px] flex-col items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
        >
          <ImagePlus className="h-5 w-5 text-amber-400" />
          <span>Thư viện</span>
        </button>

        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCapture()}
            disabled={
              isBusy ||
              isProcessingFrame ||
              disabledCapture ||
              cameraStatus !== "ready"
            }
            aria-label={defaultCaptureText}
            className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white bg-amber-500 text-slate-950 shadow-md transition-transform active:scale-95 disabled:cursor-not-allowed disabled:border-slate-600 disabled:bg-slate-700 disabled:text-slate-400"
          >
            {isBusy || isProcessingFrame ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : (
              <Camera className="h-7 w-7 stroke-[2.2]" />
            )}
          </button>
          <span className="text-[11px] font-semibold tracking-tight text-slate-300">
            {defaultCaptureText}
          </span>
        </div>

        <button
          type="button"
          onClick={() =>
            setFacingMode((prev) =>
              prev === "environment" ? "user" : "environment"
            )
          }
          disabled={isBusy || isProcessingFrame}
          aria-label="Đổi camera trước/sau"
          className="flex min-h-[48px] min-w-[76px] flex-col items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
        >
          <SwitchCamera className="h-5 w-5 text-slate-300" />
          <span>{facingMode === "environment" ? "Cam sau" : "Cam trước"}</span>
        </button>
      </div>
    </section>
  );
}
