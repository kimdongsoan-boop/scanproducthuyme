"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Camera,
  Package,
  RefreshCw,
  Search,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { VariantPickerModal } from "@/components/catalog/VariantPickerModal";
import type {
  CatalogApiResponse,
  CatalogCategoryDto,
  CatalogFamilyDto,
} from "@/components/catalog/types";
import { cn, formatVnd } from "@/lib/utils";

const SEARCH_DEBOUNCE_MS = 250;

function formatPriceRange(family: CatalogFamilyDto): string {
  if (family.min_price === null || family.max_price === null) {
    return "Chưa có giá";
  }
  if (family.min_price === family.max_price) {
    return formatVnd(family.min_price);
  }
  return `Từ ${formatVnd(family.min_price, { withUnit: false })} – ${formatVnd(
    family.max_price
  )}`;
}

/** Interactive manual product catalog supporting offline AI fallback, search, and category chips. */
export function CatalogView() {
  const searchParams = useSearchParams();
  const offlineParam = searchParams?.get("offline") === "1";

  const [aiDetectedOffline, setAiDetectedOffline] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");

  const [categories, setCategories] = useState<CatalogCategoryDto[]>([]);
  const [families, setFamilies] = useState<CatalogFamilyDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [activeFamily, setActiveFamily] = useState<CatalogFamilyDto | null>(null);

  // Debounce search text cleanly before querying /api/catalog.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Check AI health on mount when arriving directly so offline banner works automatically.
  useEffect(() => {
    if (offlineParam) return;
    const controller = new AbortController();

    void fetch("/api/health/ai", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          setAiDetectedOffline(true);
          return;
        }
        const data = (await res.json()) as { online?: boolean };
        if (data.online === false) {
          setAiDetectedOffline(true);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setAiDetectedOffline(true);
      });

    return () => controller.abort();
  }, [offlineParam]);

  // Load filtered catalog from GET /api/catalog.
  useEffect(() => {
    const controller = new AbortController();

    const params = new URLSearchParams();
    if (debouncedQuery) {
      params.set("q", debouncedQuery);
    }
    if (selectedCategoryId) {
      params.set("category_id", selectedCategoryId);
    }
    const queryStr = params.toString();
    const url = queryStr ? `/api/catalog?${queryStr}` : "/api/catalog";

    const runFetch = async () => {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const res = await fetch(url, {
          method: "GET",
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Không thể tải danh mục (HTTP ${res.status}).`);
        }

        const data = (await res.json()) as CatalogApiResponse;
        setCategories(data.categories ?? []);
        setFamilies(data.families ?? []);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : "Lỗi kết nối mạng khi tải danh mục sản phẩm.";
        setErrorMessage(message);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void runFetch();

    return () => controller.abort();
  }, [debouncedQuery, selectedCategoryId, reloadNonce]);

  const handleRetry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const showOfflineBanner = offlineParam || aiDetectedOffline;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-3 sm:px-5 sm:py-5">
      {/* AI Offline Fallback Banner */}
      {showOfflineBanner ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-300 bg-orange-50 p-3.5 text-orange-950 shadow-xs"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-orange-600" />
            <p className="text-xs leading-relaxed font-semibold sm:text-sm">
              Máy chủ AI đang ngoại tuyến — Bạn có thể tra cứu giá và thêm món
              thủ công tại đây.
            </p>
          </div>
          <Link
            href="/scan"
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-orange-500"
          >
            <Camera className="h-4 w-4" />
            <span>Thử quét lại</span>
          </Link>
        </div>
      ) : null}

      {/* Page Title & Search Bar */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-950 sm:text-xl">
              Tra cứu danh mục linh kiện
            </h1>
            <p className="text-xs text-slate-600 tabular-nums">
              Tìm theo tên nhóm, kích thước (M8x30, 6204...) hoặc mã SKU
            </p>
          </div>

          <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 tabular-nums">
            {families.length} nhóm
          </span>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Nhập tên linh kiện, cỡ mm hoặc SKU (VD: M8x30, 6204)..."
            aria-label="Tìm kiếm linh kiện"
            className="min-h-[48px] w-full rounded-2xl border border-slate-300 bg-white py-2.5 pr-11 pl-10 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-amber-500 focus:outline-none"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setDebouncedQuery("");
              }}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Category Filter Chips (Horizontal Scroll) */}
        <div
          role="tablist"
          aria-label="Lọc theo danh mục"
          className="flex gap-2 overflow-x-auto pb-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategoryId === ""}
            onClick={() => setSelectedCategoryId("")}
            className={cn(
              "inline-flex min-h-[40px] shrink-0 items-center rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors",
              selectedCategoryId === ""
                ? "border-slate-900 bg-slate-900 text-amber-400"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
            )}
          >
            Tất cả
          </button>

          {categories.map((cat) => {
            const isActive = selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedCategoryId(cat.id)}
                className={cn(
                  "inline-flex min-h-[40px] shrink-0 items-center rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors",
                  isActive
                    ? "border-slate-900 bg-slate-900 text-amber-400"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                )}
              >
                {cat.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content Area: Error / Skeleton / Empty / Product Grid */}
      {errorMessage ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
          <AlertCircle className="h-8 w-8 text-rose-600" />
          <p className="mt-2 text-sm font-bold text-rose-950">{errorMessage}</p>
          <button
            type="button"
            onClick={handleRetry}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Thử tải lại</span>
          </button>
        </div>
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 sm:gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-3.5"
            >
              <div className="h-20 w-20 shrink-0 animate-pulse rounded-xl bg-slate-200" />
              <div className="flex-1 space-y-2 py-1">
                <div className="h-3.5 w-20 animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
              </div>
            </div>
          ))}
        </div>
      ) : families.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Package className="h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-900">
            Không tìm thấy linh kiện phù hợp
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Thử đổi từ khóa ngắn hơn hoặc bỏ bộ lọc danh mục.
          </p>
          {(searchInput || selectedCategoryId) ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setDebouncedQuery("");
                setSelectedCategoryId("");
              }}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100"
            >
              Xem toàn bộ danh mục
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 sm:gap-4">
          {families.map((family) => (
            <button
              key={family.id}
              type="button"
              onClick={() => setActiveFamily(family)}
              className="group flex min-h-[112px] w-full items-center gap-3.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-xs transition-all hover:border-amber-400 hover:shadow-sm active:scale-[0.99]"
            >
              <div className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                {family.thumbnail_url ? (
                  <Image
                    src={family.thumbnail_url}
                    alt={family.name}
                    fill
                    unoptimized
                    className="object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                ) : (
                  <Package className="h-7 w-7 text-slate-400" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">
                    {family.category_name}
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-slate-500 tabular-nums">
                    {family.variant_count} cỡ
                  </span>
                </div>

                <h2 className="line-clamp-2 text-sm font-bold leading-snug text-slate-900 sm:text-base">
                  {family.name}
                </h2>

                <p className="text-sm font-extrabold text-emerald-700 tabular-nums">
                  {formatPriceRange(family)}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Variant Picker Sheet / Modal */}
      <VariantPickerModal
        family={activeFamily}
        onClose={() => setActiveFamily(null)}
      />
    </div>
  );
}
