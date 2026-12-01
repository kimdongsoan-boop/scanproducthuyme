"use client";

import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  FolderPlus,
  Loader2,
  Package,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  MEASURE_TYPE_LABELS,
  type AdminCategoryDto,
  type AdminFamilySummaryDto,
} from "@/components/admin/types";
import { cn, formatVnd } from "@/lib/utils";
import type { AiErrorResponse } from "@/types/ai";

type ActiveFilterValue = "all" | "true" | "false";

const SEARCH_DEBOUNCE_MS = 250;

function formatPriceRange(
  minPrice: number | null,
  maxPrice: number | null
): string {
  if (minPrice === null || maxPrice === null) {
    return "Chưa có giá";
  }
  if (minPrice === maxPrice) {
    return formatVnd(minPrice);
  }
  return `${formatVnd(minPrice, { withUnit: false })} – ${formatVnd(maxPrice)}`;
}

async function readApiErrorMessage(
  res: Response,
  fallback: string
): Promise<string> {
  try {
    const body = (await res.json()) as Partial<AiErrorResponse>;
    return body.message || body.error?.message || fallback;
  } catch (err) {
    void err;
    return fallback;
  }
}

/** Product families CRUD & filtering view rendered on `/admin/products`. */
export function ProductsManager() {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActiveFilterValue>("all");

  const [categories, setCategories] = useState<AdminCategoryDto[]>([]);
  const [families, setFamilies] = useState<AdminFamilySummaryDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [togglingFamilyId, setTogglingFamilyId] = useState<string | null>(null);
  const [pendingDeleteFamily, setPendingDeleteFamily] =
    useState<AdminFamilySummaryDto | null>(null);
  const [isDeletingFamily, setIsDeletingFamily] = useState(false);

  // Quick Add Category Modal state
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryOrder, setNewCategoryOrder] = useState("0");
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [categoryFormError, setCategoryFormError] = useState<string | null>(
    null
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load categories cleanly.
  useEffect(() => {
    const controller = new AbortController();

    void fetch("/api/admin/categories", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { categories?: AdminCategoryDto[] };
        setCategories(data.categories ?? []);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch admin categories:", err);
      });

    return () => controller.abort();
  }, [reloadNonce]);

  // Load filtered product families cleanly.
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (debouncedQuery) params.set("q", debouncedQuery);
    if (selectedCategoryId) params.set("category_id", selectedCategoryId);
    if (activeFilter !== "all") params.set("is_active", activeFilter);

    const qs = params.toString();
    const url = qs ? `/api/admin/families?${qs}` : "/api/admin/families";

    const runLoad = async () => {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const res = await fetch(url, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(
            await readApiErrorMessage(
              res,
              `Không thể tải danh sách nhóm sản phẩm (HTTP ${res.status}).`
            )
          );
        }

        const data = (await res.json()) as {
          families?: AdminFamilySummaryDto[];
        };
        setFamilies(data.families ?? []);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Lỗi kết nối khi tải nhóm sản phẩm."
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void runLoad();
    return () => controller.abort();
  }, [activeFilter, debouncedQuery, reloadNonce, selectedCategoryId]);

  const handleToggleActive = useCallback(
    async (family: AdminFamilySummaryDto) => {
      if (togglingFamilyId) return;
      setTogglingFamilyId(family.id);
      setActionBanner(null);

      const nextActive = !family.is_active;
      try {
        const res = await fetch(`/api/admin/families/${family.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: nextActive }),
        });

        if (!res.ok) {
          const msg = await readApiErrorMessage(
            res,
            "Không thể cập nhật trạng thái hiển thị."
          );
          setErrorMessage(msg);
          return;
        }

        setFamilies((prev) =>
          prev
            .map((item) =>
              item.id === family.id ? { ...item, is_active: nextActive } : item
            )
            .filter((item) => {
              if (activeFilter === "true") return item.is_active;
              if (activeFilter === "false") return !item.is_active;
              return true;
            })
        );
      } catch (err) {
        console.error("Failed to toggle family active status:", err);
        setErrorMessage("Lỗi mạng khi cập nhật trạng thái nhóm sản phẩm.");
      } finally {
        setTogglingFamilyId(null);
      }
    },
    [activeFilter, togglingFamilyId]
  );

  const handleConfirmDeleteFamily = async () => {
    if (!pendingDeleteFamily || isDeletingFamily) return;
    setIsDeletingFamily(true);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/admin/families/${pendingDeleteFamily.id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const msg = await readApiErrorMessage(
          res,
          "Không thể xóa nhóm sản phẩm."
        );
        setErrorMessage(msg);
        return;
      }

      setFamilies((prev) =>
        prev.filter((item) => item.id !== pendingDeleteFamily.id)
      );
      setActionBanner(`Đã xóa nhóm "${pendingDeleteFamily.name}".`);
      setPendingDeleteFamily(null);
    } catch (err) {
      console.error("Failed to delete family:", err);
      setErrorMessage("Lỗi kết nối khi xóa nhóm sản phẩm.");
    } finally {
      setIsDeletingFamily(false);
    }
  };

  const handleCreateCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isCreatingCategory) return;

    const trimmedName = newCategoryName.trim();
    if (!trimmedName) {
      setCategoryFormError("Vui lòng nhập tên danh mục.");
      return;
    }

    const parsedOrder = Number.parseInt(newCategoryOrder, 10);
    const displayOrder =
      Number.isFinite(parsedOrder) && parsedOrder >= 0 ? parsedOrder : 0;

    setIsCreatingCategory(true);
    setCategoryFormError(null);

    try {
      const res = await fetch("/api/admin/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          display_order: displayOrder,
        }),
      });

      if (!res.ok) {
        setCategoryFormError(
          await readApiErrorMessage(res, "Không thể tạo danh mục mới.")
        );
        return;
      }

      const data = (await res.json()) as { category?: AdminCategoryDto };
      if (data.category) {
        setCategories((prev) =>
          [...prev, data.category as AdminCategoryDto].sort(
            (a, b) => a.display_order - b.display_order
          )
        );
        setActionBanner(`Đã thêm danh mục "${data.category.name}".`);
      }

      setNewCategoryName("");
      setNewCategoryOrder("0");
      setIsCategoryModalOpen(false);
    } catch (err) {
      console.error("Failed to create category:", err);
      setCategoryFormError("Lỗi mạng khi tạo danh mục.");
    } finally {
      setIsCreatingCategory(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Page Header & Top Action Buttons */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
            Quản lý Nhóm &amp; Biến thể sản phẩm
          </h1>
          <p className="text-xs text-slate-600 tabular-nums sm:text-sm">
            Tổng cộng {families.length} nhóm linh kiện đang hiển thị
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => {
              setCategoryFormError(null);
              setIsCategoryModalOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 shadow-2xs transition-transform hover:bg-slate-100 active:scale-95 sm:px-3.5 sm:text-sm"
          >
            <FolderPlus className="h-4 w-4 shrink-0 text-slate-600" />
            <span className="truncate">+ Danh mục</span>
          </button>

          <Link
            href="/admin/onboarding"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 shadow-xs transition-transform hover:bg-amber-400 active:scale-95 sm:px-4 sm:text-sm"
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span className="truncate">+ Tạo nhóm mới</span>
          </Link>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs md:grid-cols-12">
        <div className="relative md:col-span-5">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm theo tên nhóm hoặc mô tả..."
            aria-label="Tìm kiếm nhóm sản phẩm"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pr-12 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setDebouncedQuery("");
              }}
              aria-label="Xóa từ khóa"
              className="absolute top-1/2 right-0.5 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-xl text-slate-500 transition-transform hover:bg-slate-200 hover:text-slate-800 active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2.5 md:col-span-7 md:grid-cols-7">
          <div className="md:col-span-4">
            <select
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              aria-label="Lọc theo danh mục"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base font-medium text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            >
              <option value="">Tất cả danh mục ({categories.length})</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={activeFilter}
              onChange={(e) =>
                setActiveFilter(e.target.value as ActiveFilterValue)
              }
              aria-label="Lọc theo trạng thái"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base font-medium text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="true">Đang bán</option>
              <option value="false">Đang ẩn</option>
            </select>
          </div>
        </div>
      </div>

      {/* Feedback Banners */}
      {actionBanner ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          <span>{actionBanner}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            aria-label="Đóng thông báo"
            className="p-1 text-emerald-700 hover:text-emerald-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Tải lại</span>
          </button>
        </div>
      ) : null}

      {/* Content Area */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-20 w-full animate-pulse rounded-2xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : families.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Package className="h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-900">
            Chưa có nhóm sản phẩm nào khớp bộ lọc
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Bắt đầu bằng cách mở Studio AI để chụp 3–5 góc mẫu cho linh kiện
            mới.
          </p>
          <Link
            href="/admin/onboarding"
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
          >
            <Camera className="h-4 w-4" />
            <span>Mở Studio Nạp Mẫu AI</span>
          </Link>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <th className="px-4 py-3">Nhóm linh kiện</th>
                    <th className="px-3 py-3">Kiểu đo</th>
                    <th className="px-3 py-3 text-center">Biến thể</th>
                    <th className="px-3 py-3 text-center">Vector AI</th>
                    <th className="px-3 py-3">Dải giá</th>
                    <th className="px-3 py-3 text-center">Đang bán</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {families.map((fam) => (
                    <tr
                      key={fam.id}
                      className="transition-colors hover:bg-slate-50/80"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                            {fam.thumbnail_url ? (
                              <Image
                                src={fam.thumbnail_url}
                                alt={fam.name}
                                fill
                                unoptimized
                                className="object-cover"
                              />
                            ) : (
                              <Package className="h-5 w-5 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <Link
                              href={`/admin/products/${fam.id}`}
                              className="block font-bold text-slate-900 hover:text-amber-700"
                            >
                              {fam.name}
                            </Link>
                            <span className="mt-0.5 inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                              {fam.category_name}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 text-xs font-medium text-slate-700">
                        {MEASURE_TYPE_LABELS[fam.measure_type]}
                      </td>

                      <td className="px-3 py-3 text-center font-bold text-slate-900 tabular-nums">
                        {fam.variant_count}
                      </td>

                      <td className="px-3 py-3 text-center">
                        {fam.embedding_count === 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            0 mẫu
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 tabular-nums">
                            {fam.embedding_count} góc
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-xs font-bold text-emerald-700 tabular-nums">
                        {formatPriceRange(fam.min_price, fam.max_price)}
                      </td>

                      <td className="px-3 py-3 text-center">
                        <ActiveToggleButton
                          checked={fam.is_active}
                          disabled={togglingFamilyId === fam.id}
                          onToggle={() => void handleToggleActive(fam)}
                          label={`Đổi trạng thái ${fam.name}`}
                        />
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/admin/products/${fam.id}`}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Chi tiết / Sửa giá</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteFamily(fam)}
                            aria-label={`Xóa ${fam.name}`}
                            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="block space-y-2.5 md:hidden">
            {families.map((fam) => (
              <article
                key={fam.id}
                className="rounded-2xl border border-slate-200 bg-white p-3.5"
              >
                <div className="flex items-start gap-3">
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                    {fam.thumbnail_url ? (
                      <Image
                        src={fam.thumbnail_url}
                        alt={fam.name}
                        fill
                        unoptimized
                        className="object-cover"
                      />
                    ) : (
                      <Package className="h-6 w-6 text-slate-400" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="line-clamp-2 text-sm font-bold leading-snug text-slate-950">
                          {fam.name}
                        </h2>
                        <p className="truncate text-[11px] font-semibold text-slate-500">
                          {fam.category_name} •{" "}
                          {MEASURE_TYPE_LABELS[fam.measure_type]}
                        </p>
                      </div>
                      <ActiveToggleButton
                        checked={fam.is_active}
                        disabled={togglingFamilyId === fam.id}
                        onToggle={() => void handleToggleActive(fam)}
                        label={`Đổi trạng thái ${fam.name}`}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 tabular-nums">
                        {fam.variant_count} biến thể
                      </span>

                      {fam.embedding_count === 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 font-bold text-amber-800 tabular-nums">
                          <AlertTriangle className="h-3 w-3" />0 mẫu AI
                        </span>
                      ) : (
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 tabular-nums">
                          {fam.embedding_count} vector AI
                        </span>
                      )}

                      <span className="ml-auto font-extrabold text-amber-700 tabular-nums">
                        {formatPriceRange(fam.min_price, fam.max_price)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-2.5">
                  <Link
                    href={`/admin/products/${fam.id}`}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition-transform hover:bg-slate-800 active:scale-95"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Chi tiết / Sửa giá</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteFamily(fam)}
                    aria-label={`Xóa ${fam.name}`}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 transition-transform hover:bg-rose-100 active:scale-95"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {/* Quick Add Category Modal */}
      {isCategoryModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Thêm danh mục sản phẩm mới"
          className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
        >
          <button
            type="button"
            aria-label="Đóng hộp thoại"
            onClick={() => setIsCategoryModalOpen(false)}
            className="fixed inset-0 bg-[#0B0C0E]/70 backdrop-blur-[2px]"
          />
          <form
            onSubmit={(e) => void handleCreateCategory(e)}
            className="animate-sheet-enter relative z-10 w-full max-w-md space-y-4 rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:rounded-2xl md:p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-950">
                Thêm danh mục mới
              </h2>
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(false)}
                aria-label="Đóng"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 transition-transform hover:bg-slate-100 active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {categoryFormError ? (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                {categoryFormError}
              </p>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="new-category-name"
                className="block text-xs font-bold text-slate-700"
              >
                Tên danh mục *
              </label>
              <input
                id="new-category-name"
                type="text"
                required
                maxLength={120}
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="VD: Long đền & Đai ốc"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="new-category-order"
                className="block text-xs font-bold text-slate-700"
              >
                Thứ tự hiển thị
              </label>
              <input
                id="new-category-order"
                type="number"
                inputMode="numeric"
                min={0}
                value={newCategoryOrder}
                onChange={(e) => setNewCategoryOrder(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 tabular-nums focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(false)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-transform hover:bg-slate-100 active:scale-95"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isCreatingCategory}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-950 px-4 py-2 text-xs font-bold text-amber-400 transition-transform hover:bg-slate-900 active:scale-95 disabled:opacity-50"
              >
                {isCreatingCategory ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                <span>Tạo danh mục</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Confirm Delete Family Modal */}
      {pendingDeleteFamily ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa nhóm sản phẩm"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Hủy xóa"
            onClick={() => !isDeletingFamily && setPendingDeleteFamily(null)}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
          />
          <div className="relative z-10 w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl">
            <h2 className="text-base font-bold text-slate-950">
              Xác nhận xóa nhóm sản phẩm?
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Bạn sắp xóa{" "}
              <strong className="text-slate-900">
                {pendingDeleteFamily.name}
              </strong>{" "}
              cùng toàn bộ biến thể giá và ảnh mẫu vector AI của nhóm này. Thao
              tác không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingFamily}
                onClick={() => setPendingDeleteFamily(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isDeletingFamily}
                onClick={() => void handleConfirmDeleteFamily()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {isDeletingFamily ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                <span>Xác nhận xóa</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ActiveToggleButton({
  checked,
  disabled,
  onToggle,
  label,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 transition-colors disabled:opacity-50",
        checked
          ? "border-emerald-600 bg-emerald-500"
          : "border-slate-300 bg-slate-200"
      )}
    >
      <span
        className={cn(
          "inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform",
          checked ? "translate-x-5" : "translate-x-0"
        )}
      />
    </button>
  );
}
