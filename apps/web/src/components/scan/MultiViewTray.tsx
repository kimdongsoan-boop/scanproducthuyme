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
  variant?: "card" | "compact-strip";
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
  variant = "card",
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

  if (variant === "compact-strip") {
    return (
      <div aria-label="Dải ảnh chụp đa góc" className="w-full space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 tabular-nums">
              {count}/{RECOMMENDED_FRAMES} góc
            </span>
            <span className="truncate text-xs font-medium text-slate-300">
              {count === 0
                ? `Gợi ý: ${nextSuggestion}`
                : count < SINGLE_SCAN_MAX_FRAMES
                  ? `Tiếp: ${nextSuggestion}`
                  : "Đủ 4 góc rõ nét"}
            </span>
          </div>

          {count > 0 ? (
            <button
              type="button"
              onClick={onClearFrames}
              disabled={isScanning}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-[#0B0C0E] px-2.5 py-1 text-xs font-semibold text-slate-200 transition-transform active:scale-95 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Xóa hết</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5 overflow-x-auto pt-1.5 pr-1 pb-0.5 no-scrollbar">
          {frames.map((frame, index) => {
            const slotBadge =
              index < RECOMMENDED_FRAMES
                ? `${index + 1}/${RECOMMENDED_FRAMES}`
                : `${index + 1}/${SINGLE_SCAN_MAX_FRAMES}`;
            return (
              <div
                key={frame.id}
                className="relative h-14 w-14 shrink-0 rounded-xl border border-white/20 bg-[#0B0C0E]"
              >
                <div className="relative h-full w-full overflow-hidden rounded-[11px]">
                  <Image
                    src={frame.previewUrl}
                    alt={`Góc chụp ${slotBadge}`}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                  <span className="absolute bottom-0.5 left-0.5 rounded bg-[#0B0C0E]/85 px-1 py-px text-[10px] font-bold text-amber-300 tabular-nums">
                    {slotBadge}
                  </span>
                </div>

                {/* Always visible delete control with expanded 44x44px hit box */}
                <button
                  type="button"
                  onClick={() => onRemoveFrame(frame.id)}
                  disabled={isScanning}
                  aria-label={`Xóa góc chụp ${slotBadge}`}
                  className="absolute -top-1.5 -right-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-white/25 bg-rose-600 text-white shadow-sm transition-transform active:scale-95 disabled:opacity-50 before:absolute before:-inset-2.5 before:content-['']"
                >
                  <X className="h-3.5 w-3.5 stroke-[2.5]" />
                </button>
              </div>
            );
          })}

          {Array.from({
            length: Math.max(0, SINGLE_SCAN_MAX_FRAMES - count),
          }).map((_, emptyOffset) => {
            const slotIndex = count + emptyOffset;
            const isNextSlot = emptyOffset === 0;
            const slotLabel =
              slotIndex < RECOMMENDED_FRAMES
                ? `${slotIndex + 1}/${RECOMMENDED_FRAMES}`
                : `${slotIndex + 1}/${SINGLE_SCAN_MAX_FRAMES}`;
            return (
              <div
                key={`compact-slot-${slotIndex}`}
                className={cn(
                  "flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl border border-dashed px-1 text-center",
                  isNextSlot
                    ? "border-amber-400/70 bg-amber-500/10 text-amber-300"
                    : "border-white/15 bg-[#0B0C0E]/70 text-slate-500"
                )}
              >
                <span className="text-[11px] font-bold tabular-nums">
                  {slotLabel}
                </span>
                <span className="mt-0.5 line-clamp-1 text-[9px] leading-none font-medium">
                  {ANGLE_GUIDE_LABELS[slotIndex]?.replace(/^\d+\.\s*/, "") ??
                    "Thêm"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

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
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition-all hover:bg-slate-100 hover:text-slate-900 active:scale-95 disabled:opacity-50"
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
            className="relative aspect-square rounded-xl border border-slate-200 bg-slate-100"
          >
            <div className="relative h-full w-full overflow-hidden rounded-[11px]">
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
            </div>
            <button
              type="button"
              onClick={() => onRemoveFrame(frame.id)}
              disabled={isScanning}
              aria-label={`Xóa góc chụp ${index + 1}`}
              className="absolute -top-1.5 -right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-rose-600 text-white shadow-sm transition-transform hover:bg-rose-500 active:scale-95 disabled:opacity-50 before:absolute before:-inset-2 before:content-['']"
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
        className="mt-3.5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-all hover:bg-amber-400 active:scale-95 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
      >
        {isScanning ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Đang nhận diện ({count} góc)...</span>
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
