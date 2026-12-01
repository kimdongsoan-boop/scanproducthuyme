"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Camera,
  PackageSearch,
  ReceiptText,
  ScanLine,
  Settings,
} from "lucide-react";
import {
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { calculateCartTotals, usePosStore } from "@/store/pos-store";
import { cn, formatVnd } from "@/lib/utils";

type AiBadgeState = "checking" | "online" | "warming" | "offline";

const HEALTH_POLL_INTERVAL_MS = 30_000;

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

interface NavItem {
  href: "/scan" | "/pos" | "/catalog";
  label: string;
  shortLabel: string;
  icon: typeof Camera;
}

const CASHIER_NAV_ITEMS: readonly NavItem[] = [
  { href: "/scan", label: "Quét Camera AI", shortLabel: "Quét AI", icon: Camera },
  { href: "/pos", label: "Bảng Tính Tiền", shortLabel: "Giỏ POS", icon: ReceiptText },
  { href: "/catalog", label: "Danh Mục Tay", shortLabel: "Danh Mục", icon: PackageSearch },
];

function AiStatusBadge() {
  const [status, setStatus] = useState<AiBadgeState>("checking");

  useEffect(() => {
    let active = true;
    let timerId: number | null = null;
    let inFlightController: AbortController | null = null;

    const checkAiHealth = async () => {
      inFlightController?.abort();
      const controller = new AbortController();
      inFlightController = controller;

      try {
        const res = await fetch("/api/health/ai", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          if (active) setStatus("offline");
          return;
        }
        const data = (await res.json()) as {
          online?: boolean;
          models_loaded?: boolean;
        };
        if (!active) return;

        if (!data.online) {
          setStatus("offline");
        } else if (data.models_loaded) {
          setStatus("online");
        } else {
          setStatus("warming");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (active) setStatus("offline");
      }
    };

    void checkAiHealth();
    timerId = window.setInterval(() => {
      void checkAiHealth();
    }, HEALTH_POLL_INTERVAL_MS);

    return () => {
      active = false;
      inFlightController?.abort();
      if (timerId !== null) {
        window.clearInterval(timerId);
      }
    };
  }, []);

  const badgeMeta: Record<
    AiBadgeState,
    { label: string; dotClass: string; pillClass: string }
  > = {
    checking: {
      label: "Đang kiểm tra",
      dotClass: "bg-slate-400",
      pillClass: "border-slate-700 bg-slate-900 text-slate-300",
    },
    online: {
      label: "AI Sẵn Sàng",
      dotClass: "bg-emerald-400",
      pillClass: "border-emerald-700/60 bg-emerald-950/60 text-emerald-300",
    },
    warming: {
      label: "Đang nạp AI",
      dotClass: "bg-amber-400 animate-pulse",
      pillClass: "border-amber-700/60 bg-amber-950/60 text-amber-300",
    },
    offline: {
      label: "AI Offline",
      dotClass: "bg-rose-400",
      pillClass: "border-rose-700/60 bg-rose-950/60 text-rose-300",
    },
  };

  const current = badgeMeta[status];

  const badgeContent = (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium tracking-tight",
        current.pillClass
      )}
      title={
        status === "offline"
          ? "Máy chủ AI ngoại tuyến — nhấn để mở Danh Mục thủ công"
          : "Trạng thái kết nối AI Engine"
      }
    >
      <span className={cn("h-2 w-2 rounded-full", current.dotClass)} />
      <span>{current.label}</span>
    </span>
  );

  if (status === "offline") {
    return (
      <Link
        href="/catalog"
        className="inline-flex min-h-[44px] items-center transition-transform active:scale-95"
      >
        {badgeContent}
      </Link>
    );
  }

  return badgeContent;
}

function CashierShellChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const hydrated = useIsHydrated();
  const items = usePosStore((s) => s.items);
  const discount = usePosStore((s) => s.discount);

  const isAdminRoute = pathname.startsWith("/admin");
  if (isAdminRoute) {
    return <>{children}</>;
  }

  const totals = hydrated
    ? calculateCartTotals(items, discount)
    : { lineCount: 0, itemCount: 0, subtotal: 0, discountApplied: 0, grandTotal: 0 };

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950 text-slate-50 pt-safe">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-2 px-3 sm:px-5">
          <Link
            href="/scan"
            className="flex min-h-[44px] items-center gap-2.5 rounded-lg pr-2 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-slate-950 shadow-sm">
              <ScanLine className="h-5 w-5 stroke-[2.25]" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-sm font-bold tracking-tight text-white">
                ScanProduct
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wider text-amber-400/90">
                POS Cơ Khí
              </span>
            </span>
          </Link>

          <nav
            aria-label="Điều hướng quầy bán hàng"
            className="hidden items-center gap-1 md:flex"
          >
            {CASHIER_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors",
                    isActive
                      ? "bg-amber-500 text-slate-950"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.shortLabel}</span>
                  {item.href === "/pos" && totals.itemCount > 0 ? (
                    <span
                      className={cn(
                        "ml-0.5 inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
                        isActive
                          ? "bg-slate-950 text-amber-400"
                          : "bg-amber-500 text-slate-950"
                      )}
                    >
                      {totals.itemCount}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <AiStatusBadge />
            {totals.grandTotal > 0 ? (
              <Link
                href="/pos"
                className="hidden items-center rounded-lg border border-emerald-700/60 bg-emerald-950/60 px-2.5 py-1 text-xs font-bold text-emerald-300 tabular-nums lg:inline-flex"
              >
                {formatVnd(totals.grandTotal)}
              </Link>
            ) : null}
            <Link
              href="/admin/products"
              aria-label="Quản trị sản phẩm"
              title="Quản trị kho & dữ liệu AI"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <Settings className="h-5 w-5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-8">
        {children}
      </main>

      <nav
        aria-label="Thanh điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[max(0.25rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
      >
        <div className="mx-auto grid h-16 max-w-lg grid-cols-3 gap-2 px-2 py-1.5">
          {CASHIER_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const showPosBadge = item.href === "/pos" && totals.itemCount > 0;

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs font-semibold transition-transform active:scale-95",
                  isActive
                    ? "bg-amber-500/15 text-amber-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span
                  className={cn(
                    "relative flex items-center justify-center",
                    isActive ? "text-amber-600" : "text-slate-500"
                  )}
                >
                  <Icon className="h-5 w-5 stroke-[2.2]" />
                  {showPosBadge ? (
                    <span className="absolute -top-1.5 -right-3 inline-flex min-w-[18px] items-center justify-center rounded-full bg-amber-600 px-1 py-px text-[10px] font-bold leading-4 text-white shadow-xs tabular-nums">
                      {totals.itemCount > 99 ? "99+" : totals.itemCount}
                    </span>
                  ) : null}
                </span>
                <span className="truncate">{item.shortLabel}</span>
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-0.5 w-8 rounded-b-full bg-amber-600"
                  />
                ) : null}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/** Root responsive PWA shell wrapping cashier routes with sticky top status bar and mobile bottom nav. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-slate-50">{children}</div>}>
      <CashierShellChrome>{children}</CashierShellChrome>
    </Suspense>
  );
}
