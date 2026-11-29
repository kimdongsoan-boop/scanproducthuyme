"use client";

import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  PackageSearch,
  ReceiptText,
  ScanLine,
  Tag,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from "react";
import { PosItemRow } from "@/components/pos/PosItemRow";
import { VisualVerificationStrip } from "@/components/pos/VisualVerificationStrip";
import { cn, formatVnd } from "@/lib/utils";
import { calculateCartTotals, usePosStore } from "@/store/pos-store";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function PosPage() {
  const hydrated = useIsHydrated();

  const items = usePosStore((s) => s.items);
  const warpedTableImage = usePosStore((s) => s.warpedTableImage);
  const tableDetections = usePosStore((s) => s.tableDetections);
  const activeScanLogId = usePosStore((s) => s.activeScanLogId);
  const discount = usePosStore((s) => s.discount);
  const note = usePosStore((s) => s.note);
  const isCorrected = usePosStore((s) => s.isCorrected);

  const setQuantity = usePosStore((s) => s.setQuantity);
  const selectVariant = usePosStore((s) => s.selectVariant);
  const replaceWithAlternative = usePosStore((s) => s.replaceWithAlternative);
  const removeItem = usePosStore((s) => s.removeItem);
  const setDiscount = usePosStore((s) => s.setDiscount);
  const setNote = usePosStore((s) => s.setNote);
  const clearCart = usePosStore((s) => s.clearCart);

  const [highlightedDetId, setHighlightedDetId] = useState<number | null>(null);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [checkoutMessage, setCheckoutMessage] = useState<string | null>(null);

  const itemListContainerRef = useRef<HTMLDivElement | null>(null);
  const visualStripContainerRef = useRef<HTMLDivElement | null>(null);

  const safeItems = useMemo(() => (hydrated ? items : []), [hydrated, items]);
  const safeWarpedImage = hydrated ? warpedTableImage : null;
  const safeDetections = useMemo(
    () => (hydrated ? tableDetections : []),
    [hydrated, tableDetections]
  );
  const safeDiscount = hydrated ? discount : 0;
  const safeNote = hydrated ? note : "";

  const totals = calculateCartTotals(safeItems, safeDiscount);

  const handleSelectDetectionOnImage = useCallback(
    (detId: number) => {
      setHighlightedDetId((prev) => (prev === detId ? null : detId));
      const matchedLine = safeItems.find((item) => item.detIds.includes(detId));
      if (!matchedLine || !itemListContainerRef.current) return;

      const rowEl = itemListContainerRef.current.querySelector<HTMLElement>(
        `[data-line-key="${CSS.escape(matchedLine.lineKey)}"]`
      );
      rowEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    [safeItems]
  );

  const handleHighlightFromRow = useCallback((detId: number) => {
    setHighlightedDetId((prev) => (prev === detId ? null : detId));
    visualStripContainerRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, []);

  const handleDiscountChange = (e: ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = e.target.value.replace(/[^0-9]/g, "");
    const parsed = digitsOnly ? Number.parseInt(digitsOnly, 10) : 0;
    setDiscount(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
  };

  const handleCompleteOrder = async () => {
    if (safeItems.length === 0 || isSubmittingOrder) return;

    setIsSubmittingOrder(true);
    setCheckoutMessage(null);

    try {
      const confirmedItems = safeItems
        .filter(
          (item) =>
            UUID_REGEX.test(item.familyId) &&
            item.variantId !== null &&
            UUID_REGEX.test(item.variantId)
        )
        .map((item) => ({
          family_id: item.familyId,
          variant_id: item.variantId as string,
          family_name: item.familyName.slice(0, 200),
          variant_label: item.variantLabel.slice(0, 120),
          quantity: item.quantity,
          unit_price: Math.max(0, Math.round(item.unitPrice)),
        }));

      if (activeScanLogId && confirmedItems.length > 0) {
        const res = await fetch(
          `/api/scan/logs/${encodeURIComponent(activeScanLogId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              confirmed_items: confirmedItems,
              is_corrected: isCorrected,
            }),
          }
        );

        if (!res.ok) {
          console.error(
            `PATCH /api/scan/logs/${activeScanLogId} failed on order clear: ${res.status}`
          );
        }
      }
    } catch (err) {
      console.error("Failed to persist scan_logs feedback on POS checkout:", err);
    } finally {
      clearCart();
      setHighlightedDetId(null);
      setIsSubmittingOrder(false);
      setCheckoutMessage("Đã chốt đơn tạm & làm mới giỏ.");
    }
  };

  if (!hydrated) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-4 sm:px-5">
        <div className="h-10 w-48 animate-pulse rounded-xl bg-slate-200" />
        <div className="h-40 w-full animate-pulse rounded-2xl bg-slate-200" />
        <div className="h-32 w-full animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  if (safeItems.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center px-4 py-10 text-center">
        {checkoutMessage ? (
          <div className="mb-6 flex w-full items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800 shadow-xs">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <span>{checkoutMessage}</span>
          </div>
        ) : null}

        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-400 shadow-xs">
          <ReceiptText className="h-8 w-8" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-900">
          Bảng tính tiền POS đang trống
        </h1>
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-600">
          Quét linh kiện qua Camera AI hoặc tra nhanh trong danh mục để lên giá
          tại quầy.
        </p>

        <div className="mt-6 grid w-full max-w-sm grid-cols-1 gap-3 sm:grid-cols-2">
          <Link
            href="/scan"
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-bold text-slate-950 shadow-xs transition-colors hover:bg-amber-400"
          >
            <Camera className="h-4 w-4" />
            <span>Quét linh kiện ngay</span>
          </Link>
          <Link
            href="/catalog"
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-900 shadow-xs transition-colors hover:bg-slate-100"
          >
            <PackageSearch className="h-4 w-4" />
            <span>Tra danh mục</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-3 pb-44 sm:px-5 sm:py-5 md:pb-28">
        {/* Top Summary Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-950 sm:text-xl">
              Bảng tính tiền POS
            </h1>
            <p className="text-xs text-slate-600 tabular-nums">
              {totals.lineCount} dòng hàng • Tổng {totals.itemCount} sản phẩm
              {isCorrected ? " • Đã hiệu chỉnh tay" : ""}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              <PackageSearch className="h-4 w-4 text-slate-500" />
              <span>Thêm từ danh mục</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                clearCart();
                setHighlightedDetId(null);
                setCheckoutMessage(null);
              }}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Xóa giỏ</span>
            </button>
          </div>
        </div>

        {/* Main Adaptive Grid: Split View on Tablet/Desktop, Stacked on Mobile */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
          {/* Left Sticky Column on Desktop when Table Image exists */}
          {safeWarpedImage ? (
            <div className="space-y-4 lg:sticky lg:top-[4.5rem] lg:col-span-5 lg:self-start">
              <div ref={visualStripContainerRef}>
                <VisualVerificationStrip
                  warpedTableImage={safeWarpedImage}
                  detections={safeDetections}
                  highlightedDetId={highlightedDetId}
                  onSelectDetection={handleSelectDetectionOnImage}
                />
              </div>

              {/* Discount & Note Panel (Desktop Left) */}
              <div className="hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:block">
                <DiscountNoteFields
                  discount={safeDiscount}
                  note={safeNote}
                  onDiscountChange={handleDiscountChange}
                  onNoteChange={setNote}
                  subtotal={totals.subtotal}
                  discountApplied={totals.discountApplied}
                />
              </div>
            </div>
          ) : null}

          {/* POS Items List */}
          <div
            ref={itemListContainerRef}
            className={cn(
              "space-y-3",
              safeWarpedImage ? "lg:col-span-7" : "lg:col-span-8"
            )}
          >
            {safeItems.map((item) => {
              const rowHighlighted =
                highlightedDetId !== null &&
                item.detIds.includes(highlightedDetId);
              return (
                <PosItemRow
                  key={item.lineKey}
                  item={item}
                  isHighlighted={rowHighlighted}
                  highlightedDetId={highlightedDetId}
                  onHighlightDet={handleHighlightFromRow}
                  onUpdateQuantity={setQuantity}
                  onSelectVariant={selectVariant}
                  onReplaceAlternative={replaceWithAlternative}
                  onRemove={removeItem}
                />
              );
            })}
          </div>

          {/* Discount & Note Panel (Mobile always here; Desktop Right when no table image) */}
          <div
            className={cn(
              "rounded-2xl border border-slate-200 bg-white p-4 shadow-xs",
              safeWarpedImage
                ? "lg:hidden"
                : "lg:sticky lg:top-[4.5rem] lg:col-span-4 lg:self-start"
            )}
          >
            <DiscountNoteFields
              discount={safeDiscount}
              note={safeNote}
              onDiscountChange={handleDiscountChange}
              onNoteChange={setNote}
              subtotal={totals.subtotal}
              discountApplied={totals.discountApplied}
            />
          </div>
        </div>
      </div>

      {/* Fixed Sticky Total Footer positioned cleanly above Mobile Bottom Nav */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 shadow-[0_-6px_20px_rgba(15,23,42,0.08)] backdrop-blur-md md:bottom-0">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-5 sm:py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <span>Tổng tiền tạm</span>
              {totals.discountApplied > 0 ? (
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
                  Giảm -{formatVnd(totals.discountApplied)}
                </span>
              ) : null}
            </div>
            <p className="text-2xl font-extrabold tracking-tight text-slate-950 tabular-nums sm:text-3xl">
              {formatVnd(totals.grandTotal)}
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <Link
              href="/scan"
              className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 transition-colors hover:bg-slate-100"
            >
              <ScanLine className="h-4 w-4 text-amber-600" />
              <span>Quét thêm</span>
            </Link>

            <button
              type="button"
              onClick={() => void handleCompleteOrder()}
              disabled={isSubmittingOrder}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{isSubmittingOrder ? "Đang chốt..." : "Xong / Đơn mới"}</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function DiscountNoteFields({
  discount,
  note,
  onDiscountChange,
  onNoteChange,
  subtotal,
  discountApplied,
}: {
  discount: number;
  note: string;
  onDiscountChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onNoteChange: (nextNote: string) => void;
  subtotal: number;
  discountApplied: number;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
        <span>Tạm tính</span>
        <span className="text-sm font-bold text-slate-900 tabular-nums">
          {formatVnd(subtotal)}
        </span>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="pos-discount-input"
          className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
        >
          <Tag className="h-3.5 w-3.5 text-amber-600" />
          <span>Chiết khấu (VNĐ)</span>
        </label>
        <input
          id="pos-discount-input"
          type="text"
          inputMode="numeric"
          value={discount > 0 ? String(discount) : ""}
          onChange={onDiscountChange}
          placeholder="0"
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none"
        />
        {discount > subtotal && subtotal > 0 ? (
          <p className="text-[11px] text-amber-700">
            Chiết khấu tối đa bằng tạm tính ({formatVnd(discountApplied)}).
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="pos-note-input"
          className="block text-xs font-bold text-slate-700"
        >
          Ghi chú ngắn
        </label>
        <input
          id="pos-note-input"
          type="text"
          maxLength={140}
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder="VD: Khách quen giảm lẻ..."
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none"
        />
      </div>
    </div>
  );
}
