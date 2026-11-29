export default function AdminOnboardingPage() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <p className="text-xs font-semibold uppercase tracking-wider text-amber-600">
        ScanProduct Admin
      </p>
      <h1 className="mt-1 text-2xl font-bold text-slate-900">
        Studio Nạp Mẫu AI (/admin/onboarding)
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        Khung trang Stepper chụp 3–5 góc sinh vector không cần train lại model —
        sẽ triển khai ở Task 5.2.
      </p>
    </div>
  );
}
