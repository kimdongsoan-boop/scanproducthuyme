import { AnalyticsDashboard } from "@/components/admin/AnalyticsDashboard";

export default function AdminAnalyticsPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
          Thống Kê Thực Nghiệm Đồ Án
        </h1>
        <p className="text-xs text-slate-600 sm:text-sm">
          Tổng hợp tỉ lệ nhận diện Top-1 / Top-3, độ trễ toàn trình và phản hồi
          chỉnh sửa thu ngân từ bảng dữ liệu thực tế <code>scan_logs</code>.
        </p>
      </div>

      <AnalyticsDashboard />
    </div>
  );
}
