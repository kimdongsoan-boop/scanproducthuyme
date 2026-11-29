import { Suspense } from "react";
import { AdminLoginForm } from "@/components/admin/AdminLoginForm";

function LoginFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-100 px-4">
      <div className="h-96 w-full max-w-md animate-pulse rounded-3xl bg-white p-8 shadow-md" />
    </div>
  );
}

export default function AdminLoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <AdminLoginForm />
    </Suspense>
  );
}
