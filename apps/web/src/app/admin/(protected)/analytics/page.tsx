export default function AdminAnalyticsPage() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <p className="text-xs font-semibold uppercase tracking-wider text-amber-600">
        ScanProduct Admin
      </p>
      <h1 className="mt-1 text-2xl font-bold text-slate-900">
        Thống Kê Thực Nghiệm (/admin/analytics)
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        Khung trang báo cáo tỉ lệ Top-1/Top-3 &amp; độ trễ từ scan_logs — sẽ
        triển khai ở Task 5.3.
      </p>
    </div>
  );
}
