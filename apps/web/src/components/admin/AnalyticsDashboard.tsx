"use client";

import Link from "next/link";
import {
  Activity,
  AlertCircle,
  BarChart3,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ScanLine,
  Target,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AdminAnalyticsResponse } from "@/components/admin/types";
import { cn } from "@/lib/utils";
import type { AiErrorResponse } from "@/types/ai";
import type { ScanMode } from "@/types/database";

type AnalyticsModeFilter = "all" | ScanMode;

function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getRelativeRange(daysInclusive: number): { from: string; to: string } {
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - Math.max(0, daysInclusive - 1));
  return {
    from: formatLocalIsoDate(start),
    to: formatLocalIsoDate(end),
  };
}

function buildAnalyticsParams(
  fromDate: string,
  toDate: string,
  modeFilter: AnalyticsModeFilter,
  format?: "json" | "csv"
): URLSearchParams {
  const params = new URLSearchParams();
  if (fromDate) params.set("from", fromDate);
  if (toDate) params.set("to", toDate);
  if (modeFilter !== "all") params.set("mode", modeFilter);
  if (format === "csv") params.set("format", "csv");
  return params;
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

/** Experimental evaluation dashboard powered by `GET /api/admin/analytics` and `scan_logs`. */
export function AnalyticsDashboard() {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [modeFilter, setModeFilter] = useState<AnalyticsModeFilter>("all");
  const [reloadNonce, setReloadNonce] = useState(0);

  const [analytics, setAnalytics] = useState<AdminAnalyticsResponse | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  const hasInvalidDateOrder =
    Boolean(fromDate) && Boolean(toDate) && fromDate > toDate;

  useEffect(() => {
    if (hasInvalidDateOrder) {
      return;
    }

    const controller = new AbortController();
    const params = buildAnalyticsParams(fromDate, toDate, modeFilter);
    const qs = params.toString();
    const url = qs ? `/api/admin/analytics?${qs}` : "/api/admin/analytics";

    const loadAnalytics = async () => {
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
            await readApiError(
              res,
              `Không thể tải số liệu thống kê (HTTP ${res.status}).`
            )
          );
        }

        const data = (await res.json()) as AdminAnalyticsResponse;
        setAnalytics(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Lỗi kết nối mạng khi tải dữ liệu thống kê."
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void loadAnalytics();
    return () => controller.abort();
  }, [fromDate, hasInvalidDateOrder, modeFilter, reloadNonce, toDate]);

  const handleApplyPreset = (days: number | "all") => {
    setErrorMessage(null);
    if (days === "all") {
      setFromDate("");
      setToDate("");
      return;
    }
    const range = getRelativeRange(days);
    setFromDate(range.from);
    setToDate(range.to);
  };

  const handleExportCsv = useCallback(async () => {
    if (isExportingCsv || hasInvalidDateOrder) return;
    setIsExportingCsv(true);
    setErrorMessage(null);

    const params = buildAnalyticsParams(fromDate, toDate, modeFilter, "csv");
    const url = `/api/admin/analytics?${params.toString()}`;

    let objectUrl: string | null = null;
    try {
      const res = await fetch(url, {
        method: "GET",
        cache: "no-store",
      });

      if (!res.ok) {
        setErrorMessage(
          await readApiError(
            res,
            `Không thể xuất file CSV báo cáo (HTTP ${res.status}).`
          )
        );
        return;
      }

      const csvBlob = await res.blob();
      objectUrl = URL.createObjectURL(csvBlob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = "scanproduct-analytics.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      console.error("Failed to export analytics CSV:", err);
      setErrorMessage("Lỗi kết nối khi xuất file CSV báo cáo Đồ án.");
    } finally {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      setIsExportingCsv(false);
    }
  }, [fromDate, hasInvalidDateOrder, isExportingCsv, modeFilter, toDate]);

  const activePreset: "7" | "30" | "all" | "custom" = (() => {
    if (!fromDate && !toDate) return "all";
    const p7 = getRelativeRange(7);
    if (fromDate === p7.from && toDate === p7.to) return "7";
    const p30 = getRelativeRange(30);
    if (fromDate === p30.from && toDate === p30.to) return "30";
    return "custom";
  })();

  const totalScans = analytics?.total_scans ?? 0;
  const confirmedScans = analytics?.confirmed_scans ?? 0;
  const hasConfirmed = confirmedScans > 0;

  const noCorrectionRate = hasConfirmed
    ? Math.max(0, Math.round((100 - (analytics?.correction_rate ?? 0)) * 10) / 10)
    : 0;

  const singleLatency = analytics?.avg_latency_single_ms ?? 0;
  const multiLatency = analytics?.avg_latency_multi_ms ?? 0;
  const latencyScaleMax = Math.max(1_200, singleLatency, multiLatency);

  const correctedList = analytics?.most_corrected_families ?? [];
  const maxCorrectionCount =
    correctedList.length > 0
      ? Math.max(...correctedList.map((f) => f.correction_count))
      : 1;

  return (
    <div className="space-y-5">
      {/* Filter & CSV Export Bar */}
      <section
        aria-label="Bộ lọc và xuất báo cáo thực nghiệm"
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Quick Date Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-xs font-bold text-slate-600">
              <Calendar className="h-3.5 w-3.5 text-slate-500" />
              Khoảng ngày:
            </span>
            {(
              [
                { id: "7", label: "7 ngày", days: 7 as const },
                { id: "30", label: "30 ngày", days: 30 as const },
                { id: "all", label: "Tất cả", days: "all" as const },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyPreset(preset.days)}
                className={cn(
                  "min-h-[36px] rounded-xl border px-3 py-1 text-xs font-bold transition-colors",
                  activePreset === preset.id
                    ? "border-slate-900 bg-slate-900 text-amber-400"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Refresh & Export CSV Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={isLoading || hasInvalidDateOrder}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", isLoading && "animate-spin")}
              />
              <span>Làm mới</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={isExportingCsv || hasInvalidDateOrder}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-xs transition-colors hover:bg-amber-400 disabled:opacity-60"
            >
              {isExportingCsv ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {isExportingCsv
                  ? "Đang xuất CSV..."
                  : "Xuất CSV báo cáo Đồ án"}
              </span>
            </button>
          </div>
        </div>

        {/* Custom Date Inputs + Mode Segmented Filter */}
        <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-3 md:grid-cols-12 md:items-end">
          <div className="space-y-1 md:col-span-3">
            <label
              htmlFor="analytics-from"
              className="block text-[11px] font-bold uppercase text-slate-500"
            >
              Từ ngày
            </label>
            <input
              id="analytics-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums focus:border-amber-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1 md:col-span-3">
            <label
              htmlFor="analytics-to"
              className="block text-[11px] font-bold uppercase text-slate-500"
            >
              Đến ngày
            </label>
            <input
              id="analytics-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums focus:border-amber-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1 md:col-span-6">
            <span className="block text-[11px] font-bold uppercase text-slate-500">
              Chế độ quét
            </span>
            <div
              role="tablist"
              aria-label="Lọc theo chế độ quét"
              className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
            >
              {(
                [
                  { id: "all", label: "Tất cả" },
                  { id: "single_multiview", label: "Quét đơn" },
                  { id: "multi_table", label: "Quét bàn" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={modeFilter === tab.id}
                  onClick={() => setModeFilter(tab.id)}
                  className={cn(
                    "min-h-[34px] rounded-lg px-2 py-1 text-xs font-bold transition-colors",
                    modeFilter === tab.id
                      ? "bg-white text-slate-950 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Date Validation Error */}
      {hasInvalidDateOrder ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-950"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>Ngày bắt đầu (&ldquo;Từ ngày&rdquo;) không được lớn hơn ngày kết thúc.</span>
        </div>
      ) : null}

      {/* API Error Banner */}
      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Thử tải lại</span>
          </button>
        </div>
      ) : null}

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-36 animate-pulse rounded-2xl border border-slate-200 bg-white"
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white" />
            <div className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          </div>
        </div>
      ) : totalScans === 0 ? (
        /* Empty State */
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center shadow-xs">
          <BarChart3 className="h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Chưa có dữ liệu thực nghiệm trong bộ lọc này
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
            Mỗi lượt quét từ màn hình Camera AI (và thao tác xác nhận / sửa tay
            trên POS) sẽ tự động ghi log vào bảng <code>scan_logs</code> để tổng
            hợp Top-1, Top-3 và độ trễ tại đây.
          </p>
          <Link
            href="/scan"
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-xs hover:bg-amber-400"
          >
            <Camera className="h-4 w-4" />
            <span>Mở Camera Quét Thử</span>
          </Link>
        </div>
      ) : analytics ? (
        <>
          {/* 4 KPI Cards */}
          <section
            aria-label="4 chỉ số KPI thực nghiệm"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {/* Card 1: Top-1 Accuracy */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Độ chính xác Top-1
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Target className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2">
                <p className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                  {hasConfirmed ? `${analytics.top1_accuracy.toFixed(1)}%` : "—"}
                </p>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    style={{
                      width: `${hasConfirmed ? Math.min(100, analytics.top1_accuracy) : 0}%`,
                    }}
                  />
                </div>
              </div>
              <p className="mt-2.5 text-xs text-slate-600 tabular-nums">
                Khớp đúng ngay gợi ý đầu tiên ({confirmedScans} lượt đã chốt)
              </p>
            </div>

            {/* Card 2: Top-3 Accuracy */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Độ chính xác Top-3
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2">
                <p className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                  {hasConfirmed ? `${analytics.top3_accuracy.toFixed(1)}%` : "—"}
                </p>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all duration-500"
                    style={{
                      width: `${hasConfirmed ? Math.min(100, analytics.top3_accuracy) : 0}%`,
                    }}
                  />
                </div>
              </div>
              <p className="mt-2.5 text-xs text-slate-600">
                Nằm trong Top 3 gợi ý sửa 1 chạm
              </p>
            </div>

            {/* Card 3: Latency Breakdown */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Độ trễ trung bình
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <Clock className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2">
                <p className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                  {analytics.avg_latency_ms} ms
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold tabular-nums">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-800">
                    Quét đơn: {analytics.avg_latency_single_ms} ms
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-800">
                    Quét bàn: {analytics.avg_latency_multi_ms} ms
                  </span>
                </div>
              </div>
              <p className="mt-2.5 text-xs text-slate-600">
                Tính toàn trình từ Next.js Gateway ↔ AI Engine
              </p>
            </div>

            {/* Card 4: Total Scans & Correction Rate */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Tổng lượt quét &amp; sửa tay
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Activity className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2">
                <p className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                  {analytics.total_scans} lượt
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold tabular-nums">
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-800">
                    Đã chốt POS: {analytics.confirmed_scans}
                  </span>
                  <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-900">
                    Sửa tay:{" "}
                    {hasConfirmed ? `${analytics.correction_rate.toFixed(1)}%` : "—"}
                  </span>
                </div>
              </div>
              <p className="mt-2.5 text-xs text-slate-600">
                Dữ liệu tổng hợp trực tiếp từ bảng scan_logs
              </p>
            </div>
          </section>

          {/* 2-Column Visual Charts (Pure Tailwind / SVG) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Left Chart: Recognition Quality */}
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div>
                <h2 className="text-sm font-bold text-slate-950">
                  So sánh chất lượng nhận diện (%)
                </h2>
                <p className="text-xs text-slate-500">
                  Đánh giá hiệu quả Multi-frame Voting và gợi ý Top-3 cho thu ngân
                </p>
              </div>

              <div className="space-y-3.5">
                <HorizontalPercentBar
                  label="Top-1 Accuracy (Khớp ngay)"
                  value={hasConfirmed ? analytics.top1_accuracy : 0}
                  displayValue={
                    hasConfirmed ? `${analytics.top1_accuracy.toFixed(1)}%` : "Chưa chốt"
                  }
                  barClass="bg-emerald-500"
                />
                <HorizontalPercentBar
                  label="Top-3 Accuracy (Khớp trong Top 3)"
                  value={hasConfirmed ? analytics.top3_accuracy : 0}
                  displayValue={
                    hasConfirmed ? `${analytics.top3_accuracy.toFixed(1)}%` : "Chưa chốt"
                  }
                  barClass="bg-amber-500"
                />
                <HorizontalPercentBar
                  label="Không cần sửa tay (100% − correction)"
                  value={noCorrectionRate}
                  displayValue={
                    hasConfirmed ? `${noCorrectionRate.toFixed(1)}%` : "Chưa chốt"
                  }
                  barClass="bg-blue-600"
                />
              </div>

              <div className="flex justify-between border-t border-slate-100 pt-2 text-[10px] font-bold text-slate-400 tabular-nums">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
            </section>

            {/* Right Chart: Latency Benchmark */}
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div>
                <h2 className="text-sm font-bold text-slate-950">
                  So sánh hiệu năng tốc độ (ms)
                </h2>
                <p className="text-xs text-slate-500">
                  Đối chiếu mốc phản hồi tức thì (300 ms) và ngưỡng quầy thu
                  ngân (1000 ms)
                </p>
              </div>

              <div className="relative space-y-4 pt-1">
                {/* Reference markers (300ms & 1000ms) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 border-l border-dashed border-emerald-400"
                  style={{
                    left: `${Math.min(96, (300 / latencyScaleMax) * 100)}%`,
                  }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 border-l border-dashed border-rose-400"
                  style={{
                    left: `${Math.min(96, (1000 / latencyScaleMax) * 100)}%`,
                  }}
                />

                <LatencyComparisonBar
                  label="Quét đơn đa góc (FastSAM + DINOv2)"
                  ms={singleLatency}
                  scaleMax={latencyScaleMax}
                  barClass="bg-slate-900"
                />
                <LatencyComparisonBar
                  label="Quét bàn ArUco (Homography + Contours)"
                  ms={multiLatency}
                  scaleMax={latencyScaleMax}
                  barClass="bg-amber-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] font-semibold text-slate-500 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-0.5 bg-emerald-500" />
                  Mốc 300 ms
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-0.5 bg-rose-500" />
                  Ngưỡng 1.000 ms
                </span>
                <span>Thang tối đa: {latencyScaleMax} ms</span>
              </div>
            </section>
          </div>

          {/* Most Corrected Families Table */}
          <section
            aria-label="Top nhóm sản phẩm hay bị người dùng sửa lại nhất"
            className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-950">
                  Top nhóm sản phẩm hay bị người dùng sửa lại nhất
                </h2>
                <p className="text-xs text-slate-600">
                  Ưu tiên chụp bổ sung thêm góc nghiêng hoặc kiểm tra ánh sáng
                  cho các nhóm có số lần sửa cao.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 tabular-nums">
                <ScanLine className="h-3.5 w-3.5" />
                {correctedList.length} nhóm
              </span>
            </div>

            {correctedList.length === 0 ? (
              <div className="flex items-center gap-3 p-6 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <span>
                  Chưa có nhóm sản phẩm nào bị đánh dấu sửa tay trong khoảng
                  thời gian đã lọc.
                </span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {correctedList.map((item, idx) => {
                  const weightPct = Math.max(
                    8,
                    Math.round(
                      (item.correction_count / maxCorrectionCount) * 100
                    )
                  );
                  return (
                    <div
                      key={item.family_id}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-slate-900 px-1.5 text-xs font-extrabold text-amber-400 tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="truncate text-sm font-bold text-slate-900">
                            {item.family_name}
                          </span>
                          <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 tabular-nums">
                            {item.correction_count} lần sửa
                          </span>
                        </div>

                        <div className="h-2 max-w-md overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-rose-500"
                            style={{ width: `${weightPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/admin/onboarding?family_id=${item.family_id}`}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          <span>Bổ sung góc chụp AI</span>
                        </Link>
                        <Link
                          href={`/admin/products/${item.family_id}`}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                        >
                          <span>Chi tiết</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function HorizontalPercentBar({
  label,
  value,
  displayValue,
  barClass,
}: {
  label: string;
  value: number;
  displayValue: string;
  barClass: string;
}) {
  const widthPct = Math.min(100, Math.max(0, value));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-700">{label}</span>
        <span className="font-extrabold text-slate-950 tabular-nums">
          {displayValue}
        </span>
      </div>
      <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={cn("h-full rounded-full transition-all duration-500", barClass)}
          style={{ width: `${widthPct}%` }}
        />
      </div>
    </div>
  );
}

function LatencyComparisonBar({
  label,
  ms,
  scaleMax,
  barClass,
}: {
  label: string;
  ms: number;
  scaleMax: number;
  barClass: string;
}) {
  const widthPct =
    ms > 0 ? Math.min(100, Math.max(4, Math.round((ms / scaleMax) * 100))) : 0;
  return (
    <div className="relative z-10 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-700">{label}</span>
        <span className="font-extrabold text-slate-950 tabular-nums">
          {ms > 0 ? `${ms} ms` : "—"}
        </span>
      </div>
      <div className="h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={cn("h-full rounded-full transition-all duration-500", barClass)}
          style={{ width: `${widthPct}%` }}
        />
      </div>
    </div>
  );
}
