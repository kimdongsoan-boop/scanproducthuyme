import { Suspense, type ReactNode } from "react";
import { AdminNav } from "@/components/admin/AdminNav";
import { requireAdminPage } from "@/lib/auth/require-admin-page";

function AdminLayoutSkeleton() {
  return (
    <div className="min-h-dvh bg-slate-50 p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="h-10 w-56 animate-pulse rounded-xl bg-slate-200" />
        <div className="h-64 w-full animate-pulse rounded-2xl bg-slate-200" />
      </div>
    </div>
  );
}

async function AdminProtectedGate({ children }: { children: ReactNode }) {
  const admin = await requireAdminPage();
  return <AdminNav adminEmail={admin.email}>{children}</AdminNav>;
}

export default function AdminProtectedLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<AdminLayoutSkeleton />}>
      <AdminProtectedGate>{children}</AdminProtectedGate>
    </Suspense>
  );
}
