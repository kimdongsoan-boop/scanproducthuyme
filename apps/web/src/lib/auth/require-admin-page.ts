import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createServerSupabaseClient } from "@/lib/supabase/server";

export interface AuthenticatedAdminPageUser {
  id: string;
  email: string;
  role: "admin";
}

/**
 * Defense-in-depth server check for protected `/admin/(protected)/*` pages & layouts.
 * Verifies Supabase session via cookies and confirms `public.users.role === 'admin'`.
 */
export async function requireAdminPage(): Promise<AuthenticatedAdminPageUser> {
  if (typeof window !== "undefined") {
    throw new Error("requireAdminPage() must only be called on the server.");
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/admin/login");
  }

  const supabaseAdmin = createAdminClient();
  const { data: userRow, error: roleError } = await supabaseAdmin
    .from("users")
    .select("id, email, role")
    .eq("id", user.id)
    .maybeSingle();

  if (roleError || !userRow || userRow.role !== "admin") {
    redirect("/admin/login?error=forbidden");
  }

  return {
    id: userRow.id,
    email: userRow.email || user.email || "admin",
    role: "admin",
  };
}
