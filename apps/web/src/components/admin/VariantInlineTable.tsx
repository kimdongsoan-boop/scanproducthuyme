"use client";

import {
  AlertCircle,
  Check,
  Loader2,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { AdminVariantDto } from "@/components/admin/types";
import { cn, formatVnd } from "@/lib/utils";
import type { AiErrorResponse } from "@/types/ai";

export interface VariantInlineTableProps {
  familyId: string;
  variants: readonly AdminVariantDto[];
  onVariantUpdated: (updated: AdminVariantDto) => void;
  onVariantCreated: (created: AdminVariantDto) => void;
  onVariantDeleted: (variantId: string) => void;
}

interface VariantDraft {
  sku_code: string;
  variant_label: string;
  length_mm: string;
  width_mm: string;
  diameter_mm: string;
  unit: string;
  price: string;
  is_active: boolean;
}

function toDraft(variant: AdminVariantDto): VariantDraft {
  return {
    sku_code: variant.sku_code,
    variant_label: variant.variant_label,
    length_mm: variant.length_mm !== null ? String(variant.length_mm) : "",
    width_mm: variant.width_mm !== null ? String(variant.width_mm) : "",
    diameter_mm: variant.diameter_mm !== null ? String(variant.diameter_mm) : "",
    unit: variant.unit,
    price: String(variant.price),
    is_active: variant.is_active,
  };
}

function parseOptionalMm(
  raw: string,
  fieldLabel: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: `${fieldLabel} phải là số ≥ 0.` };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

function parseIntegerPrice(
  raw: string
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Giá bán không được để trống." };
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 0) {
    return { ok: false, error: "Giá bán phải là số nguyên VNĐ ≥ 0." };
  }
  return { ok: true, value: num };
}

function validateAndBuildVariantPayload(draft: VariantDraft):
  | {
      ok: true;
      data: {
        sku_code: string;
        variant_label: string;
        length_mm: number | null;
        width_mm: number | null;
        diameter_mm: number | null;
        unit: string;
        price: number;
        is_active: boolean;
      };
    }
  | { ok: false; error: string } {
  const skuCode = draft.sku_code.trim();
  const variantLabel = draft.variant_label.trim();
  const unit = draft.unit.trim() || "cái";

  if (!skuCode) return { ok: false, error: "Mã SKU không được để trống." };
  if (!variantLabel)
    return { ok: false, error: "Nhãn kích thước không được để trống." };

  const lenParsed = parseOptionalMm(draft.length_mm, "Dài (mm)");
  if (!lenParsed.ok) return lenParsed;

  const widthParsed = parseOptionalMm(draft.width_mm, "Rộng (mm)");
  if (!widthParsed.ok) return widthParsed;

  const diamParsed = parseOptionalMm(draft.diameter_mm, "Đường kính (mm)");
  if (!diamParsed.ok) return diamParsed;

  const priceParsed = parseIntegerPrice(draft.price);
  if (!priceParsed.ok) return priceParsed;

  return {
    ok: true,
    data: {
      sku_code: skuCode,
      variant_label: variantLabel,
      length_mm: lenParsed.value,
      width_mm: widthParsed.value,
      diameter_mm: diamParsed.value,
      unit,
      price: priceParsed.value,
      is_active: draft.is_active,
    },
  };
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as Partial<AiErrorResponse>;
    return body.message || body.error?.message || fallback;
  } catch (err) {
    void err;
    return fallback;
  }
}

function VariantInlineRow({
  variant,
  onUpdated,
  onDeleted,
}: {
  variant: AdminVariantDto;
  onUpdated: (updated: AdminVariantDto) => void;
  onDeleted: (variantId: string) => void;
}) {
  const [draft, setDraft] = useState<VariantDraft>(() => toDraft(variant));
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const baseline = toDraft(variant);
  const isDirty =
    draft.sku_code !== baseline.sku_code ||
    draft.variant_label !== baseline.variant_label ||
    draft.length_mm !== baseline.length_mm ||
    draft.width_mm !== baseline.width_mm ||
    draft.diameter_mm !== baseline.diameter_mm ||
    draft.unit !== baseline.unit ||
    draft.price !== baseline.price ||
    draft.is_active !== baseline.is_active;

  const handleSaveRow = async () => {
    if (!isDirty || isSaving) return;

    const validated = validateAndBuildVariantPayload(draft);
    if (!validated.ok) {
      setRowError(validated.error);
      return;
    }

    setIsSaving(true);
    setRowError(null);
    setJustSaved(false);

    try {
      const res = await fetch(`/api/admin/variants/${variant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });

      if (!res.ok) {
        const msg = await readApiError(
          res,
          res.status === 409
            ? "Mã SKU đã tồn tại trong hệ thống."
            : "Không thể lưu biến thể."
        );
        setRowError(msg);
        return;
      }

      const data = (await res.json()) as { variant?: AdminVariantDto };
      if (data.variant) {
        onUpdated(data.variant);
        setDraft(toDraft(data.variant));
        setJustSaved(true);
      }
    } catch (err) {
      console.error("Failed to save variant row:", err);
      setRowError("Lỗi mạng khi lưu biến thể.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteRow = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setRowError(null);

    try {
      const res = await fetch(`/api/admin/variants/${variant.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setRowError(await readApiError(res, "Không thể xóa biến thể."));
        setIsDeleting(false);
        return;
      }
      onDeleted(variant.id);
    } catch (err) {
      console.error("Failed to delete variant row:", err);
      setRowError("Lỗi mạng khi xóa biến thể.");
      setIsDeleting(false);
    }
  };

  const updateField = <K extends keyof VariantDraft>(
    key: K,
    val: VariantDraft[K]
  ) => {
    setJustSaved(false);
    setRowError(null);
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <div
      className={cn(
        "rounded-xl border p-3 transition-colors",
        rowError
          ? "border-rose-300 bg-rose-50/50"
          : isDirty
            ? "border-amber-300 bg-amber-50/40"
            : "border-slate-200 bg-white"
      )}
    >
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-12 lg:items-center">
        <div className="col-span-1 lg:col-span-2">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Mã SKU
          </label>
          <input
            type="text"
            value={draft.sku_code}
            onChange={(e) => updateField("sku_code", e.target.value)}
            aria-label="Mã SKU"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-base font-semibold text-slate-900 focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-2">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Nhãn cỡ
          </label>
          <input
            type="text"
            value={draft.variant_label}
            onChange={(e) => updateField("variant_label", e.target.value)}
            aria-label="Nhãn kích thước"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base font-bold text-slate-900 focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-1">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Dài (mm)
          </label>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            value={draft.length_mm}
            onChange={(e) => updateField("length_mm", e.target.value)}
            placeholder="Dài"
            aria-label="Chiều dài mm"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-base text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-1">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Rộng (mm)
          </label>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            value={draft.width_mm}
            onChange={(e) => updateField("width_mm", e.target.value)}
            placeholder="Rộng"
            aria-label="Chiều rộng mm"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-base text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-1">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Ø (mm)
          </label>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            value={draft.diameter_mm}
            onChange={(e) => updateField("diameter_mm", e.target.value)}
            placeholder="Ø"
            aria-label="Đường kính mm"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-base text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-1">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            ĐVT
          </label>
          <input
            type="text"
            value={draft.unit}
            onChange={(e) => updateField("unit", e.target.value)}
            aria-label="Đơn vị tính"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-base text-slate-900 focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-1 lg:col-span-2">
          <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500 lg:hidden">
            Giá VNĐ
          </label>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={500}
            value={draft.price}
            onChange={(e) => updateField("price", e.target.value)}
            aria-label="Giá bán VNĐ"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base font-extrabold text-emerald-700 tabular-nums focus:border-amber-500 focus:outline-none lg:min-h-[38px] lg:text-xs"
          />
        </div>

        <div className="col-span-2 flex items-center justify-end gap-2 lg:col-span-2">
          <button
            type="button"
            onClick={() => updateField("is_active", !draft.is_active)}
            title={draft.is_active ? "Đang bật bán" : "Đang ẩn"}
            className={cn(
              "min-h-[44px] rounded-xl border px-3 py-1 text-xs font-bold transition-transform active:scale-95 lg:min-h-[38px] lg:px-2 lg:text-[11px]",
              draft.is_active
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-slate-300 bg-slate-100 text-slate-500"
            )}
          >
            {draft.is_active ? "Bán" : "Ẩn"}
          </button>

          <button
            type="button"
            onClick={() => void handleSaveRow()}
            disabled={!isDirty || isSaving}
            className={cn(
              "inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 py-1 text-xs font-bold transition-transform active:scale-95 lg:min-h-[38px] lg:px-2.5",
              isDirty
                ? "bg-amber-500 text-slate-950 hover:bg-amber-400"
                : justSaved
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-slate-100 text-slate-400"
            )}
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : justSaved && !isDirty ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{justSaved && !isDirty ? "Đã lưu" : "Lưu"}</span>
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDeleteRow()}
                disabled={isDeleting}
                className="min-h-[44px] rounded-xl bg-rose-600 px-3 py-1 text-xs font-bold text-white transition-transform hover:bg-rose-500 active:scale-95 lg:min-h-[38px]"
              >
                {isDeleting ? "..." : "Xóa"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 active:scale-95 lg:min-h-[38px]"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Xóa biến thể ${variant.variant_label}`}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 transition-transform hover:bg-rose-100 active:scale-95 lg:min-h-[38px] lg:min-w-[38px]"
            >
              <Trash2 className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
            </button>
          )}
        </div>
      </div>

      {rowError ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-rose-700">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{rowError}</span>
        </p>
      ) : null}
    </div>
  );
}

const EMPTY_NEW_VARIANT: VariantDraft = {
  sku_code: "",
  variant_label: "",
  length_mm: "",
  width_mm: "",
  diameter_mm: "",
  unit: "cái",
  price: "",
  is_active: true,
};

/** Inline variant pricing & dimensions editor embedded in Admin Product Detail. */
export function VariantInlineTable({
  familyId,
  variants,
  onVariantUpdated,
  onVariantCreated,
  onVariantDeleted,
}: VariantInlineTableProps) {
  const [newDraft, setNewDraft] = useState<VariantDraft>(EMPTY_NEW_VARIANT);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const handleAddVariant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isCreating) return;

    const validated = validateAndBuildVariantPayload(newDraft);
    if (!validated.ok) {
      setCreateError(validated.error);
      return;
    }

    setIsCreating(true);
    setCreateError(null);

    try {
      const res = await fetch("/api/admin/variants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family_id: familyId,
          ...validated.data,
        }),
      });

      if (!res.ok) {
        setCreateError(
          await readApiError(
            res,
            res.status === 409
              ? "Mã SKU mới bị trùng với biến thể khác."
              : "Không thể thêm biến thể mới."
          )
        );
        return;
      }

      const data = (await res.json()) as { variants?: AdminVariantDto[] };
      const created = data.variants?.[0];
      if (created) {
        onVariantCreated(created);
        setNewDraft(EMPTY_NEW_VARIANT);
      }
    } catch (err) {
      console.error("Failed to create variant:", err);
      setCreateError("Lỗi mạng khi thêm biến thể.");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-950">
            Bảng biến thể kích thước &amp; giá ({variants.length})
          </h2>
          <p className="text-xs text-slate-600">
            Chỉnh sửa trực tiếp SKU, thông số mm hoặc đơn giá VNĐ và bấm Lưu ở
            cuối dòng.
          </p>
        </div>
        {variants.length > 0 ? (
          <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 tabular-nums">
            Giá từ {formatVnd(Math.min(...variants.map((v) => v.price)))}
          </span>
        ) : null}
      </div>

      {/* Desktop Column Headers */}
      {variants.length > 0 ? (
        <div className="hidden grid-cols-12 gap-2 px-3 text-[11px] font-bold uppercase tracking-wide text-slate-500 lg:grid">
          <div className="col-span-2">Mã SKU</div>
          <div className="col-span-2">Nhãn cỡ</div>
          <div className="col-span-1">Dài mm</div>
          <div className="col-span-1">Rộng mm</div>
          <div className="col-span-1">Ø mm</div>
          <div className="col-span-1">ĐVT</div>
          <div className="col-span-2">Giá (VNĐ)</div>
          <div className="col-span-2 text-right">Hành động</div>
        </div>
      ) : null}

      {/* Variant Rows */}
      <div className="space-y-2">
        {variants.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
            Chưa có biến thể kích thước nào. Thêm ngay ở biểu mẫu bên dưới.
          </p>
        ) : (
          variants.map((variant) => (
            <VariantInlineRow
              key={variant.id}
              variant={variant}
              onUpdated={onVariantUpdated}
              onDeleted={onVariantDeleted}
            />
          ))
        )}
      </div>

      {/* Add New Variant Inline Form */}
      <form
        onSubmit={(e) => void handleAddVariant(e)}
        className="space-y-2.5 rounded-xl border border-dashed border-amber-400 bg-amber-50/40 p-3.5"
      >
        <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
          <Plus className="h-4 w-4 text-amber-600" />
          <span>Thêm biến thể mới</span>
        </p>

        {createError ? (
          <p className="flex items-center gap-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{createError}</span>
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-12">
          <input
            type="text"
            required
            placeholder="SKU (VD: BL-M8-30)"
            value={newDraft.sku_code}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, sku_code: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-base text-slate-900 focus:border-amber-500 focus:outline-none lg:col-span-2 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="text"
            required
            placeholder="Nhãn cỡ (M8x30)"
            value={newDraft.variant_label}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, variant_label: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none lg:col-span-2 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            placeholder="Dài mm"
            value={newDraft.length_mm}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, length_mm: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none lg:col-span-1 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            placeholder="Rộng mm"
            value={newDraft.width_mm}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, width_mm: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none lg:col-span-1 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            placeholder="Ø mm"
            value={newDraft.diameter_mm}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, diameter_mm: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none lg:col-span-1 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="text"
            placeholder="ĐVT"
            value={newDraft.unit}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, unit: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-base focus:border-amber-500 focus:outline-none lg:col-span-1 lg:min-h-[40px] lg:text-xs"
          />
          <input
            type="number"
            inputMode="numeric"
            required
            min={0}
            step={500}
            placeholder="Giá VNĐ"
            value={newDraft.price}
            onChange={(e) =>
              setNewDraft((d) => ({ ...d, price: e.target.value }))
            }
            className="col-span-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base font-bold tabular-nums focus:border-amber-500 focus:outline-none lg:col-span-2 lg:min-h-[40px] lg:text-xs"
          />
          <button
            type="submit"
            disabled={isCreating}
            className="col-span-1 inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-slate-950 px-3 py-1.5 text-xs font-bold text-amber-400 transition-transform hover:bg-slate-900 active:scale-95 disabled:opacity-50 lg:col-span-2 lg:min-h-[40px]"
          >
            {isCreating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            <span>Thêm dòng</span>
          </button>
        </div>
      </form>
    </section>
  );
}
