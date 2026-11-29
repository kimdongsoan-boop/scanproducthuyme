export default function PosPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center gap-3 px-6 py-12">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
        ScanProduct MVP
      </p>
      <h1 className="text-2xl font-bold text-zinc-900">
        Bảng Tính Tiền Tạm (/pos)
      </h1>
      <p className="text-sm text-zinc-600">
        Khung trang POS tạm (in-memory) &amp; đối chiếu trực quan — sẽ triển khai ở Phase 4.
      </p>
    </main>
  );
}
