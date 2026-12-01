"use client";

import Image from "next/image";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eye,
  Maximize2,
  Ruler,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn, formatDimensionsMm } from "@/lib/utils";
import type { TableDetectionMatched } from "@/types/ai";

export interface VisualVerificationStripProps {
  warpedTableImage: string | null;
  detections: readonly TableDetectionMatched[];
  highlightedDetId: number | null;
  onSelectDetection: (detId: number) => void;
}

function normalizeImageSrc(raw: string): string {
  if (raw.startsWith("data:") || raw.startsWith("http")) {
    return raw;
  }
  return `data:image/jpeg;base64,${raw}`;
}

function getDetectionColors(
  det: TableDetectionMatched,
  isHighlighted: boolean
): { stroke: string; fill: string; badgeClass: string } {
  if (isHighlighted) {
    return {
      stroke: "#2563eb",
      fill: "rgba(37, 99, 235, 0.20)",
      badgeClass: "border-white bg-blue-600 text-white ring-2 ring-blue-300",
    };
  }
  if (!det.matched || det.below_threshold) {
    return {
      stroke: "#dc2626",
      fill: "rgba(220, 38, 38, 0.14)",
      badgeClass: "border-white bg-rose-600 text-white",
    };
  }
  if (det.confidence_level === "medium") {
    return {
      stroke: "#f59e0b",
      fill: "rgba(245, 158, 11, 0.16)",
      badgeClass: "border-slate-950 bg-amber-400 text-slate-950",
    };
  }
  return {
    stroke: "#10b981",
    fill: "rgba(16, 185, 129, 0.14)",
    badgeClass: "border-white bg-emerald-600 text-white",
  };
}

/** Interactive warped-table overlay letting cashiers verify every detected item in 1 second. */
export function VisualVerificationStrip({
  warpedTableImage,
  detections,
  highlightedDetId,
  onSelectDetection,
}: VisualVerificationStripProps) {
  const [isMobileExpanded, setIsMobileExpanded] = useState(false);
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [imageDims, setImageDims] = useState<{
    width: number;
    height: number;
  } | null>(null);

  if (!warpedTableImage) {
    return null;
  }

  const imageSrc = normalizeImageSrc(warpedTableImage);
  const unmatchedCount = detections.filter(
    (d) => !d.matched || d.below_threshold
  ).length;
  const highlightedDet =
    highlightedDetId !== null
      ? detections.find((d) => d.det_id === highlightedDetId) ?? null
      : null;

  const renderAnnotatedCanvas = (inModal = false) => (
    <div className="relative w-full overflow-hidden bg-[#0B0C0E]">
      <Image
        src={imageSrc}
        alt="Ảnh mặt bàn đã căn phẳng để đối chiếu từng món"
        width={imageDims?.width ?? 1000}
        height={imageDims?.height ?? 700}
        unoptimized
        onLoad={(e) => {
          const nw = e.currentTarget.naturalWidth;
          const nh = e.currentTarget.naturalHeight;
          if (nw > 0 && nh > 0) {
            setImageDims({ width: nw, height: nh });
          }
        }}
        className={cn(
          "block h-auto w-full select-none",
          inModal && "max-h-[70dvh] object-contain"
        )}
      />

      {/* Layer 1: Vector OBB / BBox Overlay */}
      {imageDims ? (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${imageDims.width} ${imageDims.height}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {detections.map((det) => {
            const isHighlighted = det.det_id === highlightedDetId;
            const colors = getDetectionColors(det, isHighlighted);
            const r = det.rotated_box_norm;
            const useRotated = r.width > 0 && r.height > 0;

            if (useRotated) {
              const cxPx = r.cx * imageDims.width;
              const cyPx = r.cy * imageDims.height;
              const wPx = r.width * imageDims.width;
              const hPx = r.height * imageDims.height;

              return (
                <rect
                  key={det.det_id}
                  x={cxPx - wPx / 2}
                  y={cyPx - hPx / 2}
                  width={wPx}
                  height={hPx}
                  rx={4}
                  transform={`rotate(${r.angle} ${cxPx} ${cyPx})`}
                  fill={colors.fill}
                  stroke={colors.stroke}
                  strokeWidth={isHighlighted ? 3.5 : 2}
                  strokeDasharray={
                    !det.matched || det.below_threshold ? "6 4" : undefined
                  }
                  vectorEffect="non-scaling-stroke"
                />
              );
            }

            const b = det.bbox_norm;
            return (
              <rect
                key={det.det_id}
                x={b.x_min * imageDims.width}
                y={b.y_min * imageDims.height}
                width={Math.max(1, (b.x_max - b.x_min) * imageDims.width)}
                height={Math.max(1, (b.y_max - b.y_min) * imageDims.height)}
                rx={4}
                fill={colors.fill}
                stroke={colors.stroke}
                strokeWidth={isHighlighted ? 3.5 : 2}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {detections.map((det) => {
            const isHighlighted = det.det_id === highlightedDetId;
            const colors = getDetectionColors(det, isHighlighted);
            const b = det.bbox_norm;
            return (
              <rect
                key={det.det_id}
                x={b.x_min * 100}
                y={b.y_min * 100}
                width={Math.max(1, (b.x_max - b.x_min) * 100)}
                height={Math.max(1, (b.y_max - b.y_min) * 100)}
                fill={colors.fill}
                stroke={colors.stroke}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
      )}

      {/* Layer 2: Crisp Interactive HTML Index Badges (#1, #2, ...) */}
      {detections.map((det) => {
        const isHighlighted = det.det_id === highlightedDetId;
        const colors = getDetectionColors(det, isHighlighted);
        const leftPct = Math.min(93, Math.max(6, det.bbox_norm.x_min * 100));
        const topPct = Math.min(92, Math.max(7, det.bbox_norm.y_min * 100));

        return (
          <button
            key={det.det_id}
            type="button"
            onClick={() => onSelectDetection(det.det_id)}
            aria-label={`Đối chiếu vật thể số ${det.det_id}`}
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 flex h-7 min-w-[28px] items-center justify-center rounded-full border-2 px-1.5 text-xs font-extrabold shadow-md transition-transform tabular-nums active:scale-95 before:absolute before:-inset-2 before:content-['']",
              colors.badgeClass,
              isHighlighted && "z-20 scale-110"
            )}
          >
            #{det.det_id}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <section
        aria-label="Ảnh đối chiếu mặt bàn AI"
        className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3 py-2 text-white">
          <div className="flex min-w-0 items-center gap-2">
            <Eye className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="truncate text-xs font-bold tabular-nums sm:text-sm">
              Đối chiếu mặt bàn ({detections.length} món)
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsZoomOpen(true)}
              aria-label="Phóng to ảnh đối chiếu"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 text-xs font-semibold text-amber-300 transition-transform hover:bg-slate-700 active:scale-95"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Phóng to</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMobileExpanded((prev) => !prev)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 text-xs font-semibold text-slate-200 transition-transform hover:bg-slate-700 active:scale-95 lg:hidden"
            >
              <span>{isMobileExpanded ? "Thu gọn" : "Mở ảnh"}</span>
              {isMobileExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Compact Strip (default collapsed so items remain visible immediately) */}
        {!isMobileExpanded ? (
          <div className="flex items-center gap-3 p-2.5 lg:hidden">
            <button
              type="button"
              onClick={() => setIsZoomOpen(true)}
              aria-label="Xem ảnh đối chiếu mặt bàn cỡ lớn"
              className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-300 bg-[#0B0C0E] transition-transform active:scale-95"
            >
              <Image
                src={imageSrc}
                alt="Ảnh thu nhỏ đối chiếu mặt bàn"
                fill
                unoptimized
                className="object-cover"
              />
              <span className="absolute right-1 bottom-1 rounded bg-[#0B0C0E]/80 p-0.5 text-amber-400">
                <Maximize2 className="h-3 w-3" />
              </span>
            </button>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {detections.map((det) => {
                  const isHighlighted = det.det_id === highlightedDetId;
                  return (
                    <button
                      key={det.det_id}
                      type="button"
                      onClick={() => onSelectDetection(det.det_id)}
                      className={cn(
                        "inline-flex min-h-[36px] shrink-0 items-center rounded-lg border px-2.5 text-xs font-bold tabular-nums transition-transform active:scale-95",
                        isHighlighted
                          ? "border-blue-600 bg-blue-600 text-white"
                          : !det.matched || det.below_threshold
                            ? "border-rose-300 bg-rose-50 text-rose-700"
                            : det.confidence_level === "medium"
                              ? "border-amber-300 bg-amber-50 text-amber-800"
                              : "border-slate-200 bg-slate-50 text-slate-800"
                      )}
                    >
                      #{det.det_id}
                    </button>
                  );
                })}
              </div>

              {unmatchedCount > 0 ? (
                <p className="text-[11px] font-semibold text-amber-800 tabular-nums">
                  {unmatchedCount} món dưới 72% cần đối chiếu
                </p>
              ) : (
                <p className="truncate text-[11px] text-slate-500">
                  Chạm ảnh để phóng to hoặc chọn #số để rà dòng POS
                </p>
              )}
            </div>
          </div>
        ) : null}

        {/* Full Expandable Photo + SVG/Badge Overlay (Desktop always visible; Mobile when expanded) */}
        <div className={cn(!isMobileExpanded && "hidden lg:block")}>
          {renderAnnotatedCanvas(false)}

          {highlightedDet ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-950">
              <span className="font-bold">
                Đang chọn #{highlightedDet.det_id}:{" "}
                {highlightedDet.selected_family?.family_name ??
                  "Vật thể chưa khớp mẫu"}
              </span>
              {formatDimensionsMm(
                highlightedDet.length_mm,
                highlightedDet.width_mm
              ) ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-semibold text-blue-800 tabular-nums">
                  <Ruler className="h-3.5 w-3.5" />
                  {formatDimensionsMm(
                    highlightedDet.length_mm,
                    highlightedDet.width_mm
                  )}
                </span>
              ) : null}
            </div>
          ) : (
            <p className="border-t border-slate-100 bg-slate-50 px-3.5 py-1.5 text-[11px] text-slate-600">
              Chạm vào nhãn <span className="font-bold">#1, #2...</span> trên ảnh
              để sáng dòng POS tương ứng.
            </p>
          )}

          {unmatchedCount > 0 ? (
            <div className="flex items-center gap-2 border-t border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Có <strong className="tabular-nums">{unmatchedCount}</strong> vật
                thể trên khay dưới ngưỡng 72% (viền đứt đỏ) — kiểm tra hoặc thêm
                từ Danh mục nếu cần.
              </span>
            </div>
          ) : null}
        </div>
      </section>

      {/* Lightbox Zoom Modal */}
      {isZoomOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Phóng to ảnh đối chiếu mặt bàn"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0C0E]/90 p-3 backdrop-blur-xs"
        >
          <div className="animate-sheet-enter flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121418] text-white shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-amber-400" />
                <span className="text-sm font-bold tabular-nums">
                  Ảnh mặt bàn ({detections.length} vật thể)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsZoomOpen(false)}
                aria-label="Đóng ảnh phóng to"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/15 bg-[#0B0C0E] text-slate-200 transition-transform active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-2">{renderAnnotatedCanvas(true)}</div>

            {highlightedDet ? (
              <div className="border-t border-white/10 bg-[#0B0C0E] px-4 py-2.5 text-xs text-slate-200">
                <span className="font-bold text-amber-400">
                  #{highlightedDet.det_id}:
                </span>{" "}
                {highlightedDet.selected_family?.family_name ??
                  "Vật thể chưa khớp mẫu"}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
