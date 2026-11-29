"use client";

import Image from "next/image";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { POS_MAX_QUANTITY_PER_ITEM } from "@/lib/constants";
import { cn, formatDimensionsMm, formatVnd } from "@/lib/utils";
import { usePosStore } from "@/store/pos-store";
import type {
  ConfidenceLevel,
  ProductVariantOption,
  ScanFamilyCandidate,
  SingleScanApiResponse,
} from "@/types/ai";

export interface ScanResultSheetProps {
  isOpen: boolean;
  scanResult: SingleScanApiResponse | null;
  onClose: () => void;
  onScanNext: () => void;
  onGoToPos: () => void;
}

function ConfidenceBadge({
  level,
  score,
}: {
  level?: ConfidenceLevel;
  score: number;
}) {
  const pct = Math.round(score * 100);
  const resolvedLevel: ConfidenceLevel =
    level ?? (pct >= 85 ? "high" : pct >= 72 ? "medium" : "low");

  const meta: Record<
    ConfidenceLevel,
    { label: string; badgeClass: string }
  > = {
    high: {
      label: "Độ tin cậy cao",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    },
    medium: {
      label: "Cần đối chiếu",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
    },
    low: {
      label: "Độ khớp thấp",
      badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
    },
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums",
        meta[resolvedLevel].badgeClass
      )}
    >
      <span>{pct}%</span>
      <span>•</span>
      <span>{meta[resolvedLevel].label}</span>
    </span>
  );
}

function variantMatchesQuery(
  variant: ProductVariantOption,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const haystack = [
    variant.variant_label,
    variant.sku_code,
    variant.unit,
    variant.length_mm !== null ? String(variant.length_mm) : "",
    variant.width_mm !== null ? String(variant.width_mm) : "",
    variant.diameter_mm !== null ? String(variant.diameter_mm) : "",
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(q);
}

function ScanResultSheetBody({
  scanResult,
  onClose,
  onScanNext,
  onGoToPos,
}: Omit<ScanResultSheetProps, "isOpen" | "scanResult"> & {
  scanResult: SingleScanApiResponse;
}) {
  const addItem = usePosStore((s) => s.addItem);

  const candidates: ScanFamilyCandidate[] =
    scanResult.candidates.length > 0 ? scanResult.candidates : scanResult.results;
  const isBelowThreshold =
    scanResult.below_threshold || candidates.length === 0;

  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);
  const activeCandidate = candidates[selectedCandidateIndex] ?? null;

  const [selectedVariantByFamily, setSelectedVariantByFamily] = useState<
    Record<string, string>
  >({});
  const [dimensionFilter, setDimensionFilter] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [isCorrected, setIsCorrected] = useState(false);
  const [addedToPos, setAddedToPos] = useState(false);

  const filteredVariants = useMemo(() => {
    if (!activeCandidate) return [];
    return activeCandidate.variants.filter((variant) =>
      variantMatchesQuery(variant, dimensionFilter)
    );
  }, [activeCandidate, dimensionFilter]);

  const selectedVariant: ProductVariantOption | null = useMemo(() => {
    if (!activeCandidate || activeCandidate.variants.length === 0) {
      return null;
    }
    const savedId = selectedVariantByFamily[activeCandidate.family_id];
    const saved = savedId
      ? activeCandidate.variants.find((v) => v.variant_id === savedId)
      : undefined;
    return saved ?? filteredVariants[0] ?? activeCandidate.variants[0] ?? null;
  }, [activeCandidate, filteredVariants, selectedVariantByFamily]);

  const handleSelectCandidate = (idx: number) => {
    setSelectedCandidateIndex(idx);
    setDimensionFilter("");
    setAddedToPos(false);
    setIsCorrected(idx !== 0);
  };

  const handleSelectVariant = (variantId: string) => {
    if (!activeCandidate) return;
    setSelectedVariantByFamily((prev) => ({
      ...prev,
      [activeCandidate.family_id]: variantId,
    }));
    setAddedToPos(false);
  };

  const handleAddToPos = () => {
    if (!activeCandidate) return;

    addItem({
      familyId: activeCandidate.family_id,
      familyName: activeCandidate.family_name,
      categoryName: activeCandidate.category_name,
      thumbnailUrl: activeCandidate.thumbnail_url,
      variant: selectedVariant,
      variants: activeCandidate.variants,
      alternatives: candidates.filter(
        (candidate) => candidate.family_id !== activeCandidate.family_id
      ),
      similarityScore: activeCandidate.similarity_score,
      confidenceLevel:
        activeCandidate.confidence_level ?? scanResult.confidence_level,
      quantity,
      source: "single_scan",
      scanLogId: scanResult.scan_log_id,
      corrected: isCorrected,
    });

    if (scanResult.scan_log_id && selectedVariant) {
      const targetLogId = scanResult.scan_log_id;
      void fetch(`/api/scan/logs/${encodeURIComponent(targetLogId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed_items: [
            {
              family_id: activeCandidate.family_id,
              variant_id: selectedVariant.variant_id,
              family_name: activeCandidate.family_name.slice(0, 200),
              variant_label: selectedVariant.variant_label.slice(0, 120),
              quantity,
              unit_price: Math.max(0, Math.round(selectedVariant.price)),
            },
          ],
          is_corrected: isCorrected,
        }),
      })
        .then((res) => {
          if (!res.ok) {
            console.error(
              `PATCH /api/scan/logs/${targetLogId} failed with status ${res.status}`
            );
          }
        })
        .catch((err) => {
          console.error("Failed to update scan_logs confirmation:", err);
        });
    }

    setAddedToPos(true);
  };

  const unitPrice = selectedVariant?.price ?? 0;
  const lineTotal = unitPrice * quantity;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kết quả nhận diện linh kiện"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
    >
      {/* Dim Backdrop */}
      <button
        type="button"
        aria-label="Đóng bảng kết quả"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
      />

      {/* Bottom Sheet Panel */}
      <div className="relative z-10 flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Grab Handle + Header */}
        <div className="flex shrink-0 flex-col border-b border-slate-200 px-4 pt-2.5 pb-3">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Kết quả nhận diện AI
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                Đã xử lý {scanResult.frames_accepted} góc rõ nét •{" "}
                {scanResult.latency_ms} ms
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {isBelowThreshold ? (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="space-y-2">
                  <p className="text-sm font-bold text-amber-950">
                    Không tìm thấy sản phẩm khớp chắc chắn (&lt;{" "}
                    {Math.round(scanResult.threshold_used * 100)}%)
                  </p>
                  <p className="text-xs leading-relaxed text-amber-900">
                    Thử chụp lại đủ sáng, giữ khoảng cách 15–20 cm, hoặc tìm nhanh
                    trong Danh mục thủ công.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400"
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>Chụp lại</span>
                    </button>
                    <Link
                      href="/catalog"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3.5 py-2 text-xs font-bold text-slate-900 transition-colors hover:bg-amber-100"
                    >
                      <Search className="h-4 w-4" />
                      <span>Tra danh mục</span>
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {candidates.length > 0 && activeCandidate ? (
            <>
              {/* Top 1 / Top 2 / Top 3 Switcher */}
              {candidates.length > 1 ? (
                <div>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Gợi ý Top {candidates.length} — Chạm nếu AI đoán lệch
                  </p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    {candidates.slice(0, 3).map((candidate, idx) => {
                      const isActive = idx === selectedCandidateIndex;
                      return (
                        <button
                          key={candidate.family_id}
                          type="button"
                          onClick={() => handleSelectCandidate(idx)}
                          className={cn(
                            "flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors",
                            isActive
                              ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                          )}
                        >
                          <div className="min-w-0">
                            <span
                              className={cn(
                                "block text-[10px] font-bold uppercase",
                                isActive ? "text-amber-400" : "text-slate-500"
                              )}
                            >
                              Top {idx + 1}
                            </span>
                            <span className="block truncate text-xs font-semibold">
                              {candidate.family_name}
                            </span>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
                              isActive
                                ? "bg-amber-500 text-slate-950"
                                : "bg-white text-slate-700"
                            )}
                          >
                            {Math.round(candidate.similarity_score * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Selected Family Summary Card */}
              <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {activeCandidate.thumbnail_url ? (
                    <Image
                      src={activeCandidate.thumbnail_url}
                      alt={activeCandidate.family_name}
                      fill
                      unoptimized
                      className="object-cover"
                    />
                  ) : (
                    <Package className="h-7 w-7 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {activeCandidate.category_name}
                    </span>
                    <ConfidenceBadge
                      level={activeCandidate.confidence_level}
                      score={activeCandidate.similarity_score}
                    />
                  </div>
                  <h3 className="text-base font-bold leading-snug text-slate-900">
                    {activeCandidate.family_name}
                  </h3>
                </div>
              </div>

              {/* Quick Filter + Variant Chips */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    Chọn quy cách / kích thước (
                    {activeCandidate.variants.length})
                  </span>
                  {selectedVariant ? (
                    <span className="text-xs font-semibold text-slate-500">
                      SKU: {selectedVariant.sku_code}
                    </span>
                  ) : null}
                </div>

                {activeCandidate.variants.length > 3 ? (
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={dimensionFilter}
                      onChange={(e) => setDimensionFilter(e.target.value)}
                      placeholder="Lọc nhanh cỡ, mm hoặc mã SKU (VD: M8, 30)..."
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                ) : null}

                {filteredVariants.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {filteredVariants.map((variant) => {
                      const isSelected =
                        selectedVariant?.variant_id === variant.variant_id;
                      const dims = formatDimensionsMm(
                        variant.length_mm,
                        variant.width_mm,
                        variant.diameter_mm
                      );
                      return (
                        <button
                          key={variant.variant_id}
                          type="button"
                          onClick={() => handleSelectVariant(variant.variant_id)}
                          className={cn(
                            "flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all",
                            isSelected
                              ? "border-amber-500 bg-slate-900 text-white ring-2 ring-amber-400/50"
                              : "border-slate-200 bg-white text-slate-900 hover:border-slate-300 hover:bg-slate-50"
                          )}
                        >
                          <div className="min-w-0">
                            <span className="block truncate text-sm font-bold">
                              {variant.variant_label}
                            </span>
                            {dims ? (
                              <span
                                className={cn(
                                  "block text-[11px] tabular-nums",
                                  isSelected
                                    ? "text-slate-300"
                                    : "text-slate-500"
                                )}
                              >
                                {dims}
                              </span>
                            ) : null}
                          </div>
                          <span
                            className={cn(
                              "shrink-0 text-sm font-bold tabular-nums",
                              isSelected ? "text-amber-400" : "text-emerald-700"
                            )}
                          >
                            {formatVnd(variant.price)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-center text-xs text-slate-500">
                    {activeCandidate.variants.length === 0
                      ? "Nhóm sản phẩm này chưa có biến thể giá."
                      : "Không có biến thể nào khớp từ khóa lọc."}
                  </p>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Sticky Bottom CTA */}
        {candidates.length > 0 && activeCandidate ? (
          <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-3 pb-safe">
            {addedToPos ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                  <span>
                    Đã thêm {quantity} × {activeCandidate.family_name} vào POS!
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={onScanNext}
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 transition-colors hover:bg-slate-100"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Quét món tiếp</span>
                  </button>
                  <button
                    type="button"
                    onClick={onGoToPos}
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-500"
                  >
                    <span>Mở bảng POS</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Quantity Stepper */}
                <div className="flex items-center rounded-xl border border-slate-300 bg-white p-1">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    aria-label="Giảm số lượng"
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-[36px] text-center text-sm font-bold text-slate-900 tabular-nums">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity((q) =>
                        Math.min(POS_MAX_QUANTITY_PER_ITEM, q + 1)
                      )
                    }
                    aria-label="Tăng số lượng"
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                {/* Add to POS Button */}
                <button
                  type="button"
                  onClick={handleAddToPos}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-colors hover:bg-amber-400 active:scale-[0.99]"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>Thêm vào POS</span>
                  <span className="rounded-md bg-slate-950/15 px-2 py-0.5 text-xs font-extrabold tabular-nums">
                    {formatVnd(lineTotal)}
                  </span>
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Mobile-first bottom sheet displaying Single-Scan AI Top-1/2/3 matches and variant chips. */
export function ScanResultSheet({
  isOpen,
  scanResult,
  onClose,
  onScanNext,
  onGoToPos,
}: ScanResultSheetProps) {
  if (!isOpen || !scanResult) {
    return null;
  }

  const sheetKey = `${scanResult.scan_log_id ?? "no-log"}-${scanResult.latency_ms}`;

  return (
    <ScanResultSheetBody
      key={sheetKey}
      scanResult={scanResult}
      onClose={onClose}
      onScanNext={onScanNext}
      onGoToPos={onGoToPos}
    />
  );
}
