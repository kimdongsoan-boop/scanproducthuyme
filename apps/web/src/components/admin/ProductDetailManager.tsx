"use client";

import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Loader2,
  Package,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { VariantInlineTable } from "@/components/admin/VariantInlineTable";
import {
  ANGLE_TAG_LABELS,
  MEASURE_TYPE_LABELS,
  type AdminCategoryDto,
  type AdminEmbeddingDto,
  type AdminFamilyDetailResponse,
  type AdminFamilyDto,
  type AdminVariantDto,
} from "@/components/admin/types";
import type { AiErrorResponse } from "@/types/ai";
import type { MeasureType } from "@/types/database";

const DATE_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as Partial<AiErrorResponse>;
    return body.message || body.error?.message || fallback;
  } catch (err) {
    void err;
    return fallback;
  }
}

/** Detail page editor for a single product family, its vector sample images, and inline variants. */
export function ProductDetailManager({ familyId }: { familyId: string }) {
  const [categories, setCategories] = useState<AdminCategoryDto[]>([]);
  const [family, setFamily] = useState<AdminFamilyDto | null>(null);
  const [variants, setVariants] = useState<AdminVariantDto[]>([]);
  const [embeddings, setEmbeddings] = useState<AdminEmbeddingDto[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Editable Family Form State
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [measureType, setMeasureType] = useState<MeasureType>("none");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);

  const [isSavingInfo, setIsSavingInfo] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);

  // Embedding deletion state
  const [pendingDeleteEmbedding, setPendingDeleteEmbedding] =
    useState<AdminEmbeddingDto | null>(null);
  const [isDeletingEmbedding, setIsDeletingEmbedding] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    const loadAll = async () => {
      setIsLoading(true);
      setLoadError(null);

      try {
        const [famRes, catRes] = await Promise.all([
          fetch(`/api/admin/families/${encodeURIComponent(familyId)}`, {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch("/api/admin/categories", {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);

        if (!famRes.ok) {
          throw new Error(
            await readApiError(
              famRes,
              `Không thể tải thông tin nhóm sản phẩm (HTTP ${famRes.status}).`
            )
          );
        }

        const famData = (await famRes.json()) as AdminFamilyDetailResponse;
        setFamily(famData.family);
        setVariants(famData.variants ?? []);
        setEmbeddings(famData.embeddings ?? []);

        setName(famData.family.name);
        setCategoryId(famData.family.category_id);
        setMeasureType(famData.family.measure_type);
        setDescription(famData.family.description ?? "");
        setIsActive(famData.family.is_active);

        if (catRes.ok) {
          const catData = (await catRes.json()) as {
            categories?: AdminCategoryDto[];
          };
          setCategories(catData.categories ?? []);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Lỗi mạng khi tải chi tiết sản phẩm."
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void loadAll();
    return () => controller.abort();
  }, [familyId]);

  const handleSaveFamilyInfo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!family || isSavingInfo) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setInfoError("Tên nhóm sản phẩm không được để trống.");
      return;
    }

    setIsSavingInfo(true);
    setInfoError(null);
    setInfoMessage(null);

    try {
      const res = await fetch(`/api/admin/families/${family.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          category_id: categoryId,
          measure_type: measureType,
          description: description.trim() || null,
          is_active: isActive,
        }),
      });

      if (!res.ok) {
        setInfoError(
          await readApiError(res, "Không thể cập nhật thông tin nhóm sản phẩm.")
        );
        return;
      }

      const data = (await res.json()) as { family?: AdminFamilyDto };
      if (data.family) {
        setFamily(data.family);
      }
      setInfoMessage("Đã lưu thông tin nhóm sản phẩm.");
    } catch (err) {
      console.error("Failed to save family info:", err);
      setInfoError("Lỗi kết nối khi lưu thông tin.");
    } finally {
      setIsSavingInfo(false);
    }
  };

  const handleConfirmDeleteEmbedding = async () => {
    if (!pendingDeleteEmbedding || isDeletingEmbedding) return;
    setIsDeletingEmbedding(true);
    setInfoError(null);

    try {
      const res = await fetch(
        `/api/admin/embeddings/${pendingDeleteEmbedding.id}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        setInfoError(await readApiError(res, "Không thể xóa ảnh mẫu vector."));
        return;
      }

      setEmbeddings((prev) =>
        prev.filter((emb) => emb.id !== pendingDeleteEmbedding.id)
      );
      setPendingDeleteEmbedding(null);
    } catch (err) {
      console.error("Failed to delete embedding:", err);
      setInfoError("Lỗi kết nối khi xóa ảnh mẫu vector.");
    } finally {
      setIsDeletingEmbedding(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-56 w-full animate-pulse rounded-2xl bg-slate-200" />
        <div className="h-64 w-full animate-pulse rounded-2xl bg-slate-200" />
      </div>
    );
  }

  if (loadError || !family) {
    return (
      <div className="space-y-4">
        <Link
          href="/admin/products"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Quay lại danh sách</span>
        </Link>

        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-sm font-bold text-rose-900">
          {loadError ?? "Không tìm thấy nhóm sản phẩm."}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/admin/products"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Danh sách sản phẩm</span>
          </Link>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
            {family.name}
          </h1>
        </div>

        <Link
          href={`/admin/onboarding?family_id=${family.id}`}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-xs hover:bg-amber-400"
        >
          <Camera className="h-4 w-4" />
          <span>Bổ sung góc chụp AI</span>
        </Link>
      </div>

      {/* Section 1: Family Info Form */}
      <form
        onSubmit={(e) => void handleSaveFamilyInfo(e)}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-950">
            Thông tin nhóm sản phẩm
          </h2>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
            />
            <span>Đang bán trên POS</span>
          </label>
        </div>

        {infoError ? (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{infoError}</span>
          </div>
        ) : null}

        {infoMessage ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{infoMessage}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5 md:col-span-2">
            <label
              htmlFor="family-name"
              className="block text-xs font-bold text-slate-700"
            >
              Tên nhóm linh kiện *
            </label>
            <input
              id="family-name"
              type="text"
              required
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base font-semibold text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="family-category"
              className="block text-xs font-bold text-slate-700"
            >
              Danh mục *
            </label>
            <select
              id="family-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="family-measure-type"
              className="block text-xs font-bold text-slate-700"
            >
              Kiểu đo kích thước tự động
            </label>
            <select
              id="family-measure-type"
              value={measureType}
              onChange={(e) => setMeasureType(e.target.value as MeasureType)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            >
              {(Object.keys(MEASURE_TYPE_LABELS) as MeasureType[]).map((key) => (
                <option key={key} value={key}>
                  {MEASURE_TYPE_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label
              htmlFor="family-description"
              className="block text-xs font-bold text-slate-700"
            >
              Mô tả / Ghi chú tìm kiếm
            </label>
            <input
              id="family-description"
              type="text"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="VD: Thép không gỉ SUS304, ren tiêu chuẩn..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSavingInfo}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-950 px-4 py-2 text-xs font-bold text-amber-400 hover:bg-slate-900 disabled:opacity-50"
          >
            {isSavingInfo ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>Lưu thông tin</span>
          </button>
        </div>
      </form>

      {/* Section 2: Vector Embeddings Gallery */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-950">
              Kho ảnh mẫu Vector AI ({embeddings.length} góc)
            </h2>
            <p className="text-xs text-slate-600">
              Xóa các góc chụp bị mờ/sai nhãn để tăng độ chính xác nhận diện.
            </p>
          </div>

          <Link
            href={`/admin/onboarding?family_id=${family.id}`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>+ Chụp thêm góc</span>
          </Link>
        </div>

        {embeddings.length === 0 ? (
          <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-5 text-center text-xs font-medium text-amber-900">
            Nhóm này chưa có vector mẫu AI nào — bấm{" "}
            <strong className="font-bold">Bổ sung góc chụp AI</strong> để camera
            có thể nhận diện được sản phẩm này.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {embeddings.map((emb) => (
              <div
                key={emb.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
              >
                <div className="relative flex aspect-square items-center justify-center bg-slate-200">
                  {emb.sample_image_url ? (
                    <Image
                      src={emb.sample_image_url}
                      alt={`Mẫu ${ANGLE_TAG_LABELS[emb.angle_tag]}`}
                      fill
                      unoptimized
                      className="object-cover"
                    />
                  ) : (
                    <Package className="h-7 w-7 text-slate-400" />
                  )}
                  <span className="absolute top-1.5 left-1.5 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                    {ANGLE_TAG_LABELS[emb.angle_tag]}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1 px-2.5 py-1.5">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {DATE_FORMATTER.format(new Date(emb.created_at))}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteEmbedding(emb)}
                    aria-label={`Xóa mẫu ${ANGLE_TAG_LABELS[emb.angle_tag]}`}
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-rose-600 transition-transform hover:bg-rose-100 active:scale-95"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 3: Variants Inline Editor */}
      <VariantInlineTable
        familyId={family.id}
        variants={variants}
        onVariantUpdated={(updated) =>
          setVariants((prev) =>
            prev.map((v) => (v.id === updated.id ? updated : v))
          )
        }
        onVariantCreated={(created) =>
          setVariants((prev) => [...prev, created])
        }
        onVariantDeleted={(deletedId) =>
          setVariants((prev) => prev.filter((v) => v.id !== deletedId))
        }
      />

      {/* Confirm Delete Embedding Modal */}
      {pendingDeleteEmbedding ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa ảnh mẫu AI"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Hủy"
            onClick={() =>
              !isDeletingEmbedding && setPendingDeleteEmbedding(null)
            }
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
          />
          <div className="relative z-10 w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 shadow-2xl">
            <h2 className="text-base font-bold text-slate-950">
              Xóa vector mẫu AI này?
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Góc chụp{" "}
              <strong>
                {ANGLE_TAG_LABELS[pendingDeleteEmbedding.angle_tag]}
              </strong>{" "}
              sẽ bị gỡ khỏi chỉ mục pgvector và Storage.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingEmbedding}
                onClick={() => setPendingDeleteEmbedding(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isDeletingEmbedding}
                onClick={() => void handleConfirmDeleteEmbedding()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {isDeletingEmbedding ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                <span>Xóa mẫu</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
