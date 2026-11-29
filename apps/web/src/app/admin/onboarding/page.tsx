export default function AdminOnboardingPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col justify-center gap-3 px-6 py-12">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
        ScanProduct Admin
      </p>
      <h1 className="text-2xl font-bold text-zinc-900">
        Studio Nạp Mẫu AI (/admin/onboarding)
      </h1>
      <p className="text-sm text-zinc-600">
        Khung trang Stepper chụp 3–5 góc sinh vector không cần train lại model — sẽ triển khai ở Phase 5.
      </p>
    </main>
  );
}
