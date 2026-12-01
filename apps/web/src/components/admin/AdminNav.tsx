"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Camera,
  Loader2,
  LogOut,
  Package,
  ScanLine,
  ShieldCheck,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface AdminNavItem {
  href: "/admin/products" | "/admin/onboarding" | "/admin/analytics";
  label: string;
  icon: typeof Package;
}

const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { href: "/admin/products", label: "Sản phẩm", icon: Package },
  { href: "/admin/onboarding", label: "Nạp mẫu AI", icon: Camera },
  { href: "/admin/analytics", label: "Phân tích Đồ án", icon: BarChart3 },
];

export interface AdminNavProps {
  adminEmail: string;
  children: ReactNode;
}

/** Responsive Admin Studio shell: left sidebar on Desktop, top nav + horizontal tabs on Mobile. */
export function AdminNav({ adminEmail, children }: AdminNavProps) {
  const pathname = usePathname() ?? "/admin/products";
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.error("Failed to sign out admin:", error.message);
      }
    } catch (err) {
      console.error("Unexpected error signing out admin:", err);
    } finally {
      router.push("/admin/login");
      router.refresh();
    }
  };

  return (
    <div className="min-h-dvh overflow-x-clip bg-slate-50 text-slate-900 md:flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:w-64 md:flex-col md:border-r md:border-slate-800 md:bg-slate-950 md:text-slate-100">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-800 px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-slate-950 shadow-xs">
            <ShieldCheck className="h-5 w-5 stroke-[2.2]" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-bold tracking-tight text-white">
              ScanProduct Admin
            </p>
            <p className="text-[11px] font-medium text-amber-400">
              Industrial Studio
            </p>
          </div>
        </div>

        <nav
          aria-label="Điều hướng Quản trị"
          className="flex-1 space-y-1.5 px-3 py-4"
        >
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors",
                  isActive
                    ? "bg-amber-500 text-slate-950 shadow-xs"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-800 p-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Quản trị viên
            </p>
            <p className="truncate text-xs font-medium text-slate-100">
              {adminEmail}
            </p>
          </div>

          <Link
            href="/scan"
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-100 transition-colors hover:bg-slate-800"
          >
            <ScanLine className="h-4 w-4 text-amber-400" />
            <span>Về màn hình Quét AI</span>
          </Link>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={isSigningOut}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-950 disabled:opacity-50"
          >
            {isSigningOut ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
            <span>{isSigningOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header & Horizontal Tabs */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0B0C0E] text-slate-100 pt-safe md:hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-slate-950">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-bold text-white">
                Admin Studio
              </p>
              <p className="truncate text-[10px] text-slate-400">
                {adminEmail}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/scan"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#121418] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-transform hover:bg-slate-800 active:scale-95"
            >
              <ScanLine className="h-4 w-4 text-amber-400" />
              <span>Quét AI</span>
            </Link>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={isSigningOut}
              aria-label="Đăng xuất"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-900/60 bg-rose-950/40 text-rose-300 transition-transform hover:bg-rose-950 active:scale-95 disabled:opacity-50"
            >
              {isSigningOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        <nav
          aria-label="Menu Quản trị di động"
          className="flex gap-2 overflow-x-auto border-t border-slate-800 px-3 py-2 no-scrollbar"
        >
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-transform active:scale-95",
                  isActive
                    ? "bg-amber-500 text-slate-950"
                    : "border border-slate-800 bg-[#121418] text-slate-300 hover:bg-slate-800"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Main Content Area */}
      <div className="min-w-0 flex-1 md:pl-64">
        <main className="mx-auto w-full max-w-6xl px-3 py-4 sm:px-6 sm:py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
