"use client";

import Image from "next/image";
import {
  ChevronDown,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Ruler,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { POS_MAX_QUANTITY_PER_ITEM } from "@/lib/constants";
import { cn, formatDimensionsMm, formatVnd } from "@/lib/utils";
import type { PosCartItem } from "@/store/pos-store";
import type { ScanFamilyCandidate } from "@/types/ai";

export interface PosItemRowProps {
  item: PosCartItem;
  isHighlighted?: boolean;
  highlightedDetId?: number | null;
  onHighlightDet?: (detId: number) => void;
  onUpdateQuantity: (lineKey: string, nextQty: number) => void;
  onSelectVariant: (lineKey: string, variantId: string) => void;
  onReplaceAlternative: (
    lineKey: string,
    candidate: ScanFamilyCandidate
  ) => void;
  onRemove: (lineKey: string) => void;
}

/** Single POS line item supporting fast variant switching and 1-tap Top-2/3 AI correction. */
export function PosItemRow({
  item,
  isHighlighted = false,
  highlightedDetId = null,
  onHighlightDet,
  onUpdateQuantity,
  onSelectVariant,
  onReplaceAlternative,
  onRemove,
}: PosItemRowProps) {
  const [showVariantDrawer, setShowVariantDrawer] = useState(false);
  const [showAlternativesDrawer, setShowAlternativesDrawer] = useState(false);

  const lineSubtotal = Math.max(0, item.unitPrice * item.quantity);
  const measuredTag = item.measuredMm
    ? formatDimensionsMm(item.measuredMm.length_mm, item.measuredMm.width_mm)
    : null;
  const topAlternatives = item.alternatives.slice(0, 2);
  const showAlternativesNow =
    topAlternatives.length > 0 && (item.needsReview || showAlternativesDrawer);

  return (
    <article
      data-line-key={item.lineKey}
      className={cn(
        "p-3.5 transition-colors sm:p-4",
        isHighlighted
          ? "border-l-4 border-l-blue-600 bg-blue-50/40"
          : item.needsReview
            ? "border-l-4 border-l-amber-500 bg-amber-50/40"
            : "bg-white"
      )}
    >
      {/* Top Info Row */}
      <div className="flex items-start gap-3">
        <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
          {item.thumbnailUrl ? (
            <Image
              src={item.thumbnailUrl}
              alt={item.familyName}
              fill
              unoptimized
              className="object-cover"
            />
          ) : (
            <Package className="h-6 w-6 text-slate-400" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-snug text-slate-950">
                {item.familyName}
              </h3>

              {/* Detection Index Badges + Measured mm + Review Flag */}
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {item.detIds.map((detId) => (
                  <button
                    key={detId}
                    type="button"
                    onClick={() => onHighlightDet?.(detId)}
                    title={`Soi vị trí #${detId} trên ảnh mặt bàn`}
                    className={cn(
                      "inline-flex min-h-[28px] items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-transform tabular-nums active:scale-95",
                      highlightedDetId === detId
                        ? "bg-blue-600 text-white"
                        : "bg-slate-200 text-slate-800 hover:bg-blue-100 hover:text-blue-900"
                    )}
                  >
                    #{detId}
                  </button>
                ))}

                {measuredTag ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums">
                    <Ruler className="h-3 w-3 text-slate-500" />
                    Đo AI: {measuredTag}
                  </span>
                ) : null}

                {item.needsReview ? (
                  <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                    Cần kiểm tra
                  </span>
                ) : null}

                {item.corrected ? (
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Đã chỉnh tay
                  </span>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onRemove(item.lineKey)}
              aria-label={`Xóa ${item.familyName}`}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50/80 text-rose-600 transition-transform hover:bg-rose-100 active:scale-95"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Variant Trigger + Top 2/3 Correction Toggle */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {item.variants.length > 1 ? (
              <button
                type="button"
                onClick={() => setShowVariantDrawer((prev) => !prev)}
                className={cn(
                  "inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-transform active:scale-95",
                  showVariantDrawer
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100"
                )}
              >
                <span>Cỡ: {item.variantLabel}</span>
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 transition-transform",
                    showVariantDrawer && "rotate-180"
                  )}
                />
              </button>
            ) : (
              <span className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                Cỡ: {item.variantLabel}
              </span>
            )}

            {topAlternatives.length > 0 && !item.needsReview ? (
              <button
                type="button"
                onClick={() => setShowAlternativesDrawer((prev) => !prev)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-transform hover:bg-slate-50 hover:text-slate-950 active:scale-95"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Đổi nhóm khác</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline Flat Variant Chips Drawer (No nested card) */}
      {showVariantDrawer && item.variants.length > 0 ? (
        <div className="mt-3 border-t border-slate-200 pt-2.5">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Chạm để đổi kích thước / giá
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {item.variants.map((variant) => {
              const selected = variant.variant_id === item.variantId;
              const dims = formatDimensionsMm(
                variant.length_mm,
                variant.width_mm,
                variant.diameter_mm
              );
              return (
                <button
                  key={variant.variant_id}
                  type="button"
                  onClick={() => {
                    onSelectVariant(item.lineKey, variant.variant_id);
                    setShowVariantDrawer(false);
                  }}
                  className={cn(
                    "flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-transform active:scale-95",
                    selected
                      ? "border-amber-500 bg-slate-900 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100"
                  )}
                >
                  <div className="min-w-0">
                    <span className="block truncate font-bold">
                      {variant.variant_label}
                    </span>
                    {dims ? (
                      <span
                        className={cn(
                          "block text-[11px] tabular-nums",
                          selected ? "text-slate-300" : "text-slate-500"
                        )}
                      >
                        {dims}
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      "shrink-0 font-bold tabular-nums",
                      selected ? "text-amber-400" : "text-amber-700"
                    )}
                  >
                    {formatVnd(variant.price)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* One-Tap Top 2 / Top 3 Correction Chips (No nested card) */}
      {showAlternativesNow ? (
        <div className="mt-3 border-t border-amber-200/80 pt-2.5">
          <p className="mb-1.5 text-[11px] font-bold text-amber-900">
            Sửa 1 chạm nếu AI đoán nhầm nhóm:
          </p>
          <div className="flex flex-wrap gap-2">
            {topAlternatives.map((alt) => (
              <button
                key={alt.family_id}
                type="button"
                onClick={() => {
                  onReplaceAlternative(item.lineKey, alt);
                  setShowAlternativesDrawer(false);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-3 py-1.5 text-xs font-semibold text-slate-900 transition-transform hover:border-amber-500 hover:bg-amber-100 active:scale-95"
              >
                <span>Đổi sang: {alt.family_name}</span>
                {alt.similarity_score > 0 ? (
                  <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-bold text-amber-800 tabular-nums">
                    {Math.round(alt.similarity_score * 100)}%
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Bottom Price & Quantity Controls (44x44px hit targets, 8px spacing) */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onUpdateQuantity(item.lineKey, item.quantity - 1)}
            aria-label={`Giảm số lượng ${item.familyName}`}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
          >
            <Minus className="h-4 w-4" />
          </button>

          <span className="min-w-[36px] text-center text-base font-extrabold text-slate-950 tabular-nums">
            {item.quantity}
          </span>

          <button
            type="button"
            onClick={() =>
              onUpdateQuantity(
                item.lineKey,
                Math.min(POS_MAX_QUANTITY_PER_ITEM, item.quantity + 1)
              )
            }
            aria-label={`Tăng số lượng ${item.familyName}`}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-slate-50 text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="text-right">
          <p className="text-xs font-medium text-slate-500 tabular-nums">
            {formatVnd(item.unitPrice)} / {item.unit}
          </p>
          <p className="text-lg font-extrabold text-slate-950 tabular-nums">
            {formatVnd(lineSubtotal)}
          </p>
        </div>
      </div>
    </article>
  );
}
