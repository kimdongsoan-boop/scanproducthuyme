"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ScanLine,
  ShieldCheck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/client";

function sanitizeAdminNextPath(rawNext: string | null): string {
  if (
    rawNext &&
    rawNext.startsWith("/admin/") &&
    !rawNext.startsWith("/admin/login")
  ) {
    return rawNext;
  }
  return "/admin/products";
}

/** Client login form authenticating via Supabase Auth and verifying `admin` role. */
export function AdminLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const nextUrl = sanitizeAdminNextPath(searchParams?.get("next") ?? null);
  const errorParam = searchParams?.get("error");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(
    errorParam === "forbidden"
      ? "Tài khoản hiện tại không có quyền Quản trị (admin)."
      : null
  );

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setFormError("Vui lòng nhập đầy đủ Email và Mật khẩu.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      const supabase = createBrowserSupabaseClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (signInError) {
        setFormError("Email hoặc mật khẩu không chính xác. Vui lòng thử lại.");
        return;
      }

      // Confirm caller holds admin role before entering Admin Studio.
      const checkRes = await fetch("/api/admin/categories", {
        method: "GET",
        cache: "no-store",
      });

      if (checkRes.status === 401 || checkRes.status === 403) {
        await supabase.auth.signOut();
        setFormError("Tài khoản này chưa được cấp quyền Quản trị (admin).");
        return;
      }

      if (!checkRes.ok) {
        setFormError("Không thể xác minh phiên quản trị. Vui lòng thử lại.");
        return;
      }

      router.push(nextUrl);
      router.refresh();
    } catch (err) {
      console.error("Admin login error:", err);
      setFormError("Lỗi kết nối máy chủ xác thực. Vui lòng thử lại.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-slate-100 px-4 py-8 pt-safe pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-lg sm:p-8">
        {/* Header Brand */}
        <div className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#121418] text-amber-400 shadow-sm">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950">
            Đăng nhập Admin Studio
          </h1>
          <p className="text-xs leading-relaxed text-slate-600">
            Quản lý danh mục sản phẩm, bảng giá biến thể và nạp mẫu vector AI.
          </p>
        </div>

        {/* Error Alert */}
        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-semibold text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{formError}</span>
          </div>
        ) : null}

        {/* Login Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="admin-email"
              className="block text-xs font-bold uppercase tracking-wide text-slate-700"
            >
              Email quản trị
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="admin-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@cuahang.vn"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pr-3 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="admin-password"
              className="block text-xs font-bold uppercase tracking-wide text-slate-700"
            >
              Mật khẩu
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pr-12 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                className="absolute top-1/2 right-1 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-xl text-slate-500 transition-transform hover:bg-slate-200 hover:text-slate-900 active:scale-95"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-amber-400 shadow-xs transition-transform hover:bg-slate-900 active:scale-95 disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Đang xác thực...</span>
              </>
            ) : (
              <span>Đăng nhập Quản trị</span>
            )}
          </button>
        </form>

        <div className="border-t border-slate-200 pt-4 text-center">
          <Link
            href="/scan"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-slate-600 transition-transform hover:bg-slate-100 hover:text-slate-950 active:scale-95"
          >
            <ScanLine className="h-4 w-4 text-amber-600" />
            <span>Quay lại màn hình Quét AI (/scan)</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
