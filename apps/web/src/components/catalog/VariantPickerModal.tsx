"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Minus,
  Package,
  Plus,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  toProductVariantOption,
  type CatalogFamilyDto,
  type CatalogVariantDto,
} from "@/components/catalog/types";
import { POS_MAX_QUANTITY_PER_ITEM } from "@/lib/constants";
import { cn, formatDimensionsMm, formatVnd } from "@/lib/utils";
import { usePosStore } from "@/store/pos-store";

export interface VariantPickerModalProps {
  family: CatalogFamilyDto | null;
  onClose: () => void;
}

function variantMatchesQuery(
  variant: CatalogVariantDto,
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

function VariantPickerModalBody({
  family,
  onClose,
}: {
  family: CatalogFamilyDto;
  onClose: () => void;
}) {
  const addItem = usePosStore((s) => s.addItem);

  const [filterText, setFilterText] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    family.variants[0]?.id ?? null
  );
  const [quantity, setQuantity] = useState(1);
  const [addedSuccess, setAddedSuccess] = useState(false);

  const filteredVariants = useMemo(
    () => family.variants.filter((v) => variantMatchesQuery(v, filterText)),
    [family.variants, filterText]
  );

  const activeVariant: CatalogVariantDto | null = useMemo(() => {
    if (family.variants.length === 0) return null;
    const match = selectedVariantId
      ? family.variants.find((v) => v.id === selectedVariantId)
      : undefined;
    return match ?? filteredVariants[0] ?? family.variants[0] ?? null;
  }, [family.variants, filteredVariants, selectedVariantId]);

  const handleAdd = () => {
    const mappedVariants = family.variants.map(toProductVariantOption);
    const activeOption = activeVariant
      ? toProductVariantOption(activeVariant)
      : null;

    addItem({
      familyId: family.id,
      familyName: family.name,
      categoryName: family.category_name,
      thumbnailUrl: family.thumbnail_url,
      variant: activeOption,
      variants: mappedVariants,
      quantity,
      source: "catalog",
      corrected: false,
    });

    setAddedSuccess(true);
  };

  const unitPrice = activeVariant?.price ?? 0;
  const lineTotal = unitPrice * quantity;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Chọn kích thước cho ${family.name}`}
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
    >
      {/* Translucent Backdrop */}
      <button
        type="button"
        aria-label="Đóng hộp chọn kích thước"
        onClick={onClose}
        className="fixed inset-0 bg-[#0B0C0E]/70 backdrop-blur-[2px]"
      />

      {/* Modal / Mobile Bottom Sheet */}
      <div className="animate-sheet-enter relative z-10 flex max-h-[85dvh] w-full max-w-lg flex-col overflow-y-auto overscroll-contain rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl md:rounded-2xl md:border">
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 shrink-0 border-b border-slate-200 bg-white/95 px-4 pt-2 pb-3 backdrop-blur-sm">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-300 md:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                {family.thumbnail_url ? (
                  <Image
                    src={family.thumbnail_url}
                    alt={family.name}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                ) : (
                  <Package className="h-6 w-6 text-slate-400" />
                )}
              </div>
              <div className="min-w-0">
                <span className="inline-block rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {family.category_name}
                </span>
                <h2 className="mt-0.5 text-base font-bold leading-snug text-slate-950">
                  {family.name}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-transform hover:bg-slate-100 hover:text-slate-900 active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {family.description ? (
            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
              {family.description}
            </p>
          ) : null}
        </div>

        {/* Variant Selection Body */}
        <div className="flex-1 space-y-3 px-4 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-600 tabular-nums">
              Chọn cỡ / biến thể ({family.variants.length})
            </span>
            {activeVariant ? (
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                SKU: {activeVariant.sku_code}
              </span>
            ) : null}
          </div>

          {family.variants.length > 3 ? (
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Lọc nhanh cỡ, mm hoặc mã SKU..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pr-11 pl-9 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none md:text-sm"
              />
              {filterText ? (
                <button
                  type="button"
                  onClick={() => setFilterText("")}
                  aria-label="Xóa từ khóa lọc"
                  className="absolute top-1/2 right-0.5 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-xl text-slate-400 transition-transform hover:text-slate-700 active:scale-95"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          ) : null}

          {filteredVariants.length > 0 ? (
            <div className="flex flex-wrap gap-2 md:grid md:grid-cols-2">
              {filteredVariants.map((variant) => {
                const isSelected = activeVariant?.id === variant.id;
                const dims = formatDimensionsMm(
                  variant.length_mm,
                  variant.width_mm,
                  variant.diameter_mm
                );
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => {
                      setSelectedVariantId(variant.id);
                      setAddedSuccess(false);
                    }}
                    className={cn(
                      "flex min-h-[44px] grow basis-[calc(50%-0.25rem)] items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-all active:scale-95 md:basis-auto",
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
                            isSelected ? "text-slate-300" : "text-slate-500"
                          )}
                        >
                          {dims}
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={cn(
                        "shrink-0 text-sm font-bold tabular-nums",
                        isSelected ? "text-amber-400" : "text-amber-700"
                      )}
                    >
                      {formatVnd(variant.price)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              {family.variants.length === 0
                ? "Nhóm sản phẩm này chưa có quy cách giá khả dụng."
                : "Không tìm thấy quy cách nào khớp từ khóa lọc."}
            </p>
          )}
        </div>

        {/* Sticky Bottom Action Footer */}
        <div className="sticky bottom-0 z-20 mt-auto shrink-0 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
          {addedSuccess ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <span>
                  Đã thêm {quantity} × {family.name} vào POS!
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex min-h-[48px] items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 transition-transform hover:bg-slate-100 active:scale-95"
                >
                  Chọn món khác
                </button>
                <Link
                  href="/pos"
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-bold text-white transition-transform hover:bg-emerald-500 active:scale-95"
                >
                  <span>Mở bảng POS</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex shrink-0 items-center rounded-xl border border-slate-300 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Giảm số lượng"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 transition-transform hover:bg-slate-100 active:scale-95"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="min-w-[32px] text-center text-sm font-bold text-slate-900 tabular-nums">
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
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 transition-transform hover:bg-slate-100 active:scale-95"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleAdd}
                disabled={family.variants.length === 0}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-transform hover:bg-amber-400 active:scale-95 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              >
                <ShoppingBag className="h-4 w-4 shrink-0" />
                <span className="truncate">Thêm vào POS</span>
                {activeVariant ? (
                  <span className="shrink-0 rounded-md bg-slate-950/15 px-2 py-0.5 text-xs font-extrabold tabular-nums">
                    {formatVnd(lineTotal)}
                  </span>
                ) : null}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Variant picker sheet/modal triggered when tapping a product family card in /catalog. */
export function VariantPickerModal({
  family,
  onClose,
}: VariantPickerModalProps) {
  if (!family) return null;
  return <VariantPickerModalBody key={family.id} family={family} onClose={onClose} />;
}
