"use client";

import Image from "next/image";
import { Loader2, Sparkles, Trash2, X } from "lucide-react";
import { SINGLE_SCAN_MAX_FRAMES } from "@/lib/constants";
import { cn } from "@/lib/utils";

export interface CapturedTrayFrame {
  id: string;
  file: File;
  previewUrl: string;
  sizeKb: number;
}

export interface MultiViewTrayProps {
  frames: readonly CapturedTrayFrame[];
  onRemoveFrame: (id: string) => void;
  onClearFrames: () => void;
  onScan: () => void;
  isScanning: boolean;
}

const ANGLE_GUIDE_LABELS = [
  "1. Mặt trên",
  "2. Góc nghiêng 45°",
  "3. Mặt hông",
  "4. Cận cảnh",
] as const;

const RECOMMENDED_FRAMES = 3;

export function MultiViewTray({
  frames,
  onRemoveFrame,
  onClearFrames,
  onScan,
  isScanning,
}: MultiViewTrayProps) {
  const count = frames.length;
  const displayRatio = `${Math.min(count, RECOMMENDED_FRAMES)}/${RECOMMENDED_FRAMES}`;
  const progressPercent = Math.min(
    100,
    Math.round((count / RECOMMENDED_FRAMES) * 100)
  );
  const nextSuggestion =
    count < SINGLE_SCAN_MAX_FRAMES
      ? ANGLE_GUIDE_LABELS[count] ?? ANGLE_GUIDE_LABELS[3]
      : "Đã đủ tối đa 4 góc";

  return (
    <section
      aria-label="Khay ảnh quét đơn đa góc"
      className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4"
    >
      {/* Progress Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Khay góc chụp ({count}/{SINGLE_SCAN_MAX_FRAMES})
            </h2>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 tabular-nums">
              {displayRatio} góc chuẩn
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-600">
            {count === 0
              ? `Gợi ý bắt đầu: ${nextSuggestion}`
              : count < SINGLE_SCAN_MAX_FRAMES
                ? `Gợi ý góc tiếp theo: ${nextSuggestion}`
                : "Sẵn sàng đối chiếu AI đa góc"}
          </p>
        </div>

        {count > 0 ? (
          <button
            type="button"
            onClick={onClearFrames}
            disabled={isScanning}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Xóa hết</span>
          </button>
        ) : null}
      </div>

      {/* Progress Bar */}
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-300",
            count >= RECOMMENDED_FRAMES ? "bg-emerald-500" : "bg-amber-500"
          )}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Captured Thumbnails + Empty Guide Slots */}
      <div className="mt-3 grid grid-cols-4 gap-2">
        {frames.map((frame, index) => (
          <div
            key={frame.id}
            className="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
          >
            <Image
              src={frame.previewUrl}
              alt={`Góc chụp ${index + 1}`}
              fill
              unoptimized
              className="object-cover"
            />
            <span className="absolute bottom-1 left-1 rounded-md bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
              {frame.sizeKb} KB
            </span>
            <button
              type="button"
              onClick={() => onRemoveFrame(frame.id)}
              disabled={isScanning}
              aria-label={`Xóa góc chụp ${index + 1}`}
              className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-slate-950/80 text-white transition-colors hover:bg-rose-600 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}

        {Array.from({
          length: Math.max(0, SINGLE_SCAN_MAX_FRAMES - count),
        }).map((_, emptyOffset) => {
          const slotIndex = count + emptyOffset;
          const isNextSlot = emptyOffset === 0;
          return (
            <div
              key={`slot-${slotIndex}`}
              className={cn(
                "flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed p-1.5 text-center",
                isNextSlot
                  ? "border-amber-400 bg-amber-50/70 text-amber-800"
                  : "border-slate-200 bg-slate-50 text-slate-400"
              )}
            >
              <span className="text-[11px] font-bold tabular-nums">
                #{slotIndex + 1}
              </span>
              <span className="mt-0.5 line-clamp-2 text-[10px] leading-tight font-medium">
                {ANGLE_GUIDE_LABELS[slotIndex]?.replace(/^\d+\.\s*/, "") ??
                  "Góc thêm"}
              </span>
            </div>
          );
        })}
      </div>

      {/* Primary Scan Trigger */}
      <button
        type="button"
        onClick={onScan}
        disabled={count === 0 || isScanning}
        className="mt-3.5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-colors hover:bg-amber-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
      >
        {isScanning ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Đang phân tích AI ({count} góc)...</span>
          </>
        ) : (
          <>
            <Sparkles className="h-5 w-5" />
            <span>
              {count > 0
                ? `Quét nhận diện AI (${count} góc)`
                : "Chụp ít nhất 1 góc để quét AI"}
            </span>
          </>
        )}
      </button>
    </section>
  );
}
