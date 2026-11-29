"use client";

import Image from "next/image";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eye,
  Ruler,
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
  const [isExpanded, setIsExpanded] = useState(true);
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

  return (
    <section
      aria-label="Ảnh đối chiếu mặt bàn AI"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3.5 py-2.5 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <Eye className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <h2 className="truncate text-xs font-bold sm:text-sm">
              Ảnh đối chiếu mặt bàn ({detections.length} vật thể)
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700 lg:hidden"
        >
          <span>{isExpanded ? "Thu gọn" : "Mở ảnh"}</span>
          {isExpanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Expandable Photo + SVG/Badge Overlay */}
      <div className={cn(!isExpanded && "hidden lg:block")}>
        <div className="relative w-full overflow-hidden bg-slate-950">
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
            className="block h-auto w-full select-none"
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
            const leftPct = Math.min(93, Math.max(5, det.bbox_norm.x_min * 100));
            const topPct = Math.min(93, Math.max(6, det.bbox_norm.y_min * 100));

            return (
              <button
                key={det.det_id}
                type="button"
                onClick={() => onSelectDetection(det.det_id)}
                aria-label={`Đối chiếu vật thể số ${det.det_id}`}
                style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                className={cn(
                  "absolute -translate-x-1/2 -translate-y-1/2 flex h-7 min-w-[28px] items-center justify-center rounded-full border-2 px-1.5 text-xs font-extrabold shadow-md transition-transform tabular-nums active:scale-95",
                  colors.badgeClass,
                  isHighlighted && "z-20 scale-115"
                )}
              >
                #{det.det_id}
              </button>
            );
          })}
        </div>

        {/* Highlighted Detection Info Strip */}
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

        {/* Unmatched Warning Tag */}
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
  );
}
