import type { User } from "@supabase/supabase-js";
import { AiProxyError } from "@/lib/ai/proxy";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createServerSupabaseClient } from "@/lib/supabase/server";

export interface AuthenticatedAdmin {
  user: User;
  role: "admin";
}

/**
 * Verify current Supabase Auth session and confirm `public.users.role === 'admin'`.
 * Throws AiProxyError(401/403, "UNAUTHORIZED") on failure.
 */
export async function requireAdmin(): Promise<AuthenticatedAdmin> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AiProxyError(
      401,
      "UNAUTHORIZED",
      "Yêu cầu đăng nhập quản trị."
    );
  }

  const supabaseAdmin = createAdminClient();
  const { data: userRow, error: roleError } = await supabaseAdmin
    .from("users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (roleError || !userRow || userRow.role !== "admin") {
    throw new AiProxyError(
      403,
      "UNAUTHORIZED",
      "Tài khoản không có quyền quản trị."
    );
  }

  return { user, role: "admin" };
}
