export default function AdminLoginPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-3 px-6 py-12">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
        ScanProduct Admin
      </p>
      <h1 className="text-2xl font-bold text-zinc-900">
        Đăng Nhập Quản Trị (/admin/login)
      </h1>
      <p className="text-sm text-zinc-600">
        Khung trang đăng nhập Email/Mật khẩu bằng Supabase Auth — sẽ triển khai ở Phase 5.
      </p>
    </main>
  );
}
