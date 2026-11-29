"use client";

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { POS_MAX_QUANTITY_PER_ITEM } from "@/lib/constants";
import type {
  ConfidenceLevel,
  MultiScanApiResponse,
  ProductVariantOption,
  ScanFamilyCandidate,
  TableDetectionMatched,
  TablePosGroupedItem,
} from "@/types/ai";

export type PosItemSource = "single_scan" | "multi_scan" | "catalog";

export interface PosCartItem {
  lineKey: string;
  familyId: string;
  familyName: string;
  categoryName?: string;
  thumbnailUrl: string | null;
  variantId: string | null;
  skuCode: string | null;
  variantLabel: string;
  unit: string;
  unitPrice: number;
  quantity: number;
  variants: ProductVariantOption[];
  alternatives: ScanFamilyCandidate[];
  similarityScore: number | null;
  confidenceLevel?: ConfidenceLevel;
  needsReview?: boolean;
  detIds: number[];
  measuredMm?: {
    length_mm: number | null;
    width_mm: number | null;
  };
  source: PosItemSource;
  corrected?: boolean;
}

export interface AddPosItemPayload {
  familyId: string;
  familyName: string;
  categoryName?: string;
  thumbnailUrl: string | null;
  variant: ProductVariantOption | null;
  variants: ProductVariantOption[];
  alternatives?: ScanFamilyCandidate[];
  similarityScore?: number | null;
  confidenceLevel?: ConfidenceLevel;
  quantity?: number;
  source: PosItemSource;
  scanLogId?: string | null;
  corrected?: boolean;
}

export interface LoadMultiScanOptions {
  mode?: "replace" | "append";
}

export interface PosTotals {
  lineCount: number;
  itemCount: number;
  subtotal: number;
  discountApplied: number;
  grandTotal: number;
}

interface PosState {
  items: PosCartItem[];
  warpedTableImage: string | null;
  tableDetections: TableDetectionMatched[];
  activeScanLogId: string | null;
  discount: number;
  note: string;
  isCorrected: boolean;

  addItem: (payload: AddPosItemPayload) => void;
  loadMultiScanResult: (
    response: MultiScanApiResponse,
    options?: LoadMultiScanOptions
  ) => void;
  setQuantity: (lineKey: string, quantity: number) => void;
  incrementQuantity: (lineKey: string, delta?: number) => void;
  selectVariant: (lineKey: string, variantId: string) => void;
  replaceWithAlternative: (
    lineKey: string,
    candidate: ScanFamilyCandidate,
    preferredVariantId?: string | null
  ) => void;
  removeItem: (lineKey: string) => void;
  setDiscount: (discount: number) => void;
  setNote: (note: string) => void;
  setActiveScanLogId: (scanLogId: string | null) => void;
  clearCart: () => void;
}

export function buildPosLineKey(
  familyId: string,
  variantId: string | null
): string {
  return `${familyId}::${variantId ?? "default"}`;
}

function clampQuantity(qty: number): number {
  if (!Number.isFinite(qty)) return 1;
  return Math.min(POS_MAX_QUANTITY_PER_ITEM, Math.max(1, Math.round(qty)));
}

function mapGroupedItemToCartItem(grouped: TablePosGroupedItem): PosCartItem {
  const matchedVariant = grouped.variant_id
    ? grouped.variants.find((v) => v.variant_id === grouped.variant_id) ?? null
    : grouped.variants[0] ?? null;

  return {
    lineKey: grouped.line_key,
    familyId: grouped.family_id,
    familyName: grouped.family_name,
    thumbnailUrl: grouped.thumbnail_url,
    variantId: grouped.variant_id,
    skuCode: matchedVariant?.sku_code ?? null,
    variantLabel: grouped.variant_label,
    unit: grouped.unit,
    unitPrice: grouped.unit_price,
    quantity: clampQuantity(grouped.quantity),
    variants: grouped.variants,
    alternatives: grouped.alternatives,
    similarityScore: grouped.similarity_score,
    confidenceLevel: grouped.confidence_level,
    needsReview: grouped.needs_review,
    detIds: grouped.det_ids,
    measuredMm: grouped.measured_mm,
    source: "multi_scan",
    corrected: false,
  };
}

function mergeCartItems(
  baseItems: readonly PosCartItem[],
  incoming: PosCartItem
): PosCartItem[] {
  const idx = baseItems.findIndex((item) => item.lineKey === incoming.lineKey);
  if (idx === -1) {
    return [...baseItems, incoming];
  }
  const existing = baseItems[idx];
  const merged: PosCartItem = {
    ...existing,
    quantity: clampQuantity(existing.quantity + incoming.quantity),
    detIds: Array.from(new Set([...existing.detIds, ...incoming.detIds])),
    variants: incoming.variants.length > 0 ? incoming.variants : existing.variants,
    alternatives:
      incoming.alternatives.length > 0
        ? incoming.alternatives
        : existing.alternatives,
    corrected: Boolean(existing.corrected || incoming.corrected),
  };
  return [
    ...baseItems.slice(0, idx),
    merged,
    ...baseItems.slice(idx + 1),
  ];
}

function createSafeSessionStorage(): StateStorage {
  return {
    getItem: (name) => {
      if (typeof window === "undefined") return null;
      try {
        return window.sessionStorage.getItem(name);
      } catch (err) {
        void err;
        return null;
      }
    },
    setItem: (name, value) => {
      if (typeof window === "undefined") return;
      try {
        window.sessionStorage.setItem(name, value);
      } catch (err) {
        // Guard against QuotaExceededError cleanly without breaking POS interaction.
        void err;
      }
    },
    removeItem: (name) => {
      if (typeof window === "undefined") return;
      try {
        window.sessionStorage.removeItem(name);
      } catch (err) {
        void err;
      }
    },
  };
}

/** Pure selector helper computing cart subtotal, clamped discount, and grand total. */
export function calculateCartTotals(
  items: readonly PosCartItem[],
  discount: number
): PosTotals {
  let itemCount = 0;
  let subtotal = 0;

  for (const item of items) {
    const qty = Math.max(0, item.quantity);
    const price = Math.max(0, item.unitPrice);
    itemCount += qty;
    subtotal += qty * price;
  }

  const safeDiscount = Number.isFinite(discount)
    ? Math.max(0, Math.round(discount))
    : 0;
  const discountApplied = Math.min(subtotal, safeDiscount);
  const grandTotal = Math.max(0, subtotal - discountApplied);

  return {
    lineCount: items.length,
    itemCount,
    subtotal,
    discountApplied,
    grandTotal,
  };
}

export const usePosStore = create<PosState>()(
  persist(
    (set) => ({
      items: [],
      warpedTableImage: null,
      tableDetections: [],
      activeScanLogId: null,
      discount: 0,
      note: "",
      isCorrected: false,

      addItem: (payload) =>
        set((state) => {
          const activeVariant = payload.variant ?? payload.variants[0] ?? null;
          const variantId = activeVariant?.variant_id ?? null;
          const nextItem: PosCartItem = {
            lineKey: buildPosLineKey(payload.familyId, variantId),
            familyId: payload.familyId,
            familyName: payload.familyName,
            categoryName: payload.categoryName,
            thumbnailUrl: payload.thumbnailUrl,
            variantId,
            skuCode: activeVariant?.sku_code ?? null,
            variantLabel: activeVariant?.variant_label ?? "Mặc định",
            unit: activeVariant?.unit ?? "cái",
            unitPrice: activeVariant?.price ?? 0,
            quantity: clampQuantity(payload.quantity ?? 1),
            variants: payload.variants,
            alternatives: payload.alternatives ?? [],
            similarityScore: payload.similarityScore ?? null,
            confidenceLevel: payload.confidenceLevel,
            needsReview: false,
            detIds: [],
            source: payload.source,
            corrected: Boolean(payload.corrected),
          };

          return {
            items: mergeCartItems(state.items, nextItem),
            activeScanLogId: payload.scanLogId ?? state.activeScanLogId,
            isCorrected: Boolean(state.isCorrected || payload.corrected),
          };
        }),

      loadMultiScanResult: (response, options = {}) =>
        set((state) => {
          const mode = options.mode ?? "replace";
          const incomingItems = response.pos_items.map(mapGroupedItemToCartItem);

          let nextItems: PosCartItem[];
          if (mode === "append") {
            nextItems = incomingItems.reduce<PosCartItem[]>(
              (acc, item) => mergeCartItems(acc, item),
              [...state.items]
            );
          } else {
            nextItems = incomingItems;
          }

          return {
            items: nextItems,
            warpedTableImage: response.warped_image_base64 || null,
            tableDetections: response.detections,
            activeScanLogId: response.scan_log_id,
            isCorrected: mode === "append" ? state.isCorrected : false,
          };
        }),

      setQuantity: (lineKey, quantity) =>
        set((state) => {
          if (!Number.isFinite(quantity) || quantity <= 0) {
            return {
              items: state.items.filter((item) => item.lineKey !== lineKey),
            };
          }
          const clamped = clampQuantity(quantity);
          return {
            items: state.items.map((item) =>
              item.lineKey === lineKey ? { ...item, quantity: clamped } : item
            ),
          };
        }),

      incrementQuantity: (lineKey, delta = 1) =>
        set((state) => {
          const target = state.items.find((item) => item.lineKey === lineKey);
          if (!target) return state;
          const nextQty = target.quantity + delta;
          if (nextQty <= 0) {
            return {
              items: state.items.filter((item) => item.lineKey !== lineKey),
            };
          }
          const clamped = clampQuantity(nextQty);
          return {
            items: state.items.map((item) =>
              item.lineKey === lineKey ? { ...item, quantity: clamped } : item
            ),
          };
        }),

      selectVariant: (lineKey, variantId) =>
        set((state) => {
          const target = state.items.find((item) => item.lineKey === lineKey);
          if (!target) return state;
          const nextVariant = target.variants.find(
            (variant) => variant.variant_id === variantId
          );
          if (!nextVariant) return state;

          const newLineKey = buildPosLineKey(
            target.familyId,
            nextVariant.variant_id
          );
          const updatedItem: PosCartItem = {
            ...target,
            lineKey: newLineKey,
            variantId: nextVariant.variant_id,
            skuCode: nextVariant.sku_code,
            variantLabel: nextVariant.variant_label,
            unit: nextVariant.unit,
            unitPrice: nextVariant.price,
            needsReview: false,
            corrected: true,
          };

          const remaining = state.items.filter(
            (item) => item.lineKey !== lineKey
          );
          return {
            items: mergeCartItems(remaining, updatedItem),
            isCorrected: true,
          };
        }),

      replaceWithAlternative: (lineKey, candidate, preferredVariantId) =>
        set((state) => {
          const target = state.items.find((item) => item.lineKey === lineKey);
          if (!target) return state;

          const chosenVariant =
            (preferredVariantId
              ? candidate.variants.find(
                  (v) => v.variant_id === preferredVariantId
                )
              : undefined) ??
            candidate.variants[0] ??
            null;

          const currentAsAlternative: ScanFamilyCandidate = {
            rank: 0,
            family_id: target.familyId,
            family_name: target.familyName,
            category_id: "",
            category_name: target.categoryName ?? "",
            thumbnail_url: target.thumbnailUrl,
            measure_type: "none",
            similarity_score: target.similarityScore ?? 0,
            matched_angles_count: 1,
            confidence_level: target.confidenceLevel,
            variants: target.variants,
          };

          const nextAlternatives = [
            ...target.alternatives.filter(
              (alt) => alt.family_id !== candidate.family_id
            ),
            currentAsAlternative,
          ].filter(
            (alt, idx, arr) =>
              alt.family_id !== candidate.family_id &&
              arr.findIndex((x) => x.family_id === alt.family_id) === idx
          );

          const variantId = chosenVariant?.variant_id ?? null;
          const updatedItem: PosCartItem = {
            ...target,
            lineKey: buildPosLineKey(candidate.family_id, variantId),
            familyId: candidate.family_id,
            familyName: candidate.family_name,
            categoryName: candidate.category_name,
            thumbnailUrl: candidate.thumbnail_url,
            variantId,
            skuCode: chosenVariant?.sku_code ?? null,
            variantLabel: chosenVariant?.variant_label ?? "Mặc định",
            unit: chosenVariant?.unit ?? "cái",
            unitPrice: chosenVariant?.price ?? 0,
            variants: candidate.variants,
            alternatives: nextAlternatives,
            similarityScore: candidate.similarity_score,
            confidenceLevel: candidate.confidence_level ?? target.confidenceLevel,
            needsReview: false,
            corrected: true,
          };

          const remaining = state.items.filter(
            (item) => item.lineKey !== lineKey
          );
          return {
            items: mergeCartItems(remaining, updatedItem),
            isCorrected: true,
          };
        }),

      removeItem: (lineKey) =>
        set((state) => ({
          items: state.items.filter((item) => item.lineKey !== lineKey),
        })),

      setDiscount: (discount) =>
        set(() => ({
          discount: Number.isFinite(discount)
            ? Math.max(0, Math.round(discount))
            : 0,
        })),

      setNote: (note) =>
        set(() => ({
          note,
        })),

      setActiveScanLogId: (scanLogId) =>
        set(() => ({
          activeScanLogId: scanLogId,
        })),

      clearCart: () =>
        set(() => ({
          items: [],
          warpedTableImage: null,
          tableDetections: [],
          activeScanLogId: null,
          discount: 0,
          note: "",
          isCorrected: false,
        })),
    }),
    {
      name: "scanproduct-pos-v1",
      storage: createJSONStorage(createSafeSessionStorage),
      partialize: (state) => ({
        items: state.items,
        activeScanLogId: state.activeScanLogId,
        discount: state.discount,
        note: state.note,
        isCorrected: state.isCorrected,
      }),
    }
  )
);
