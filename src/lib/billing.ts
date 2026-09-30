import type { SupabaseClient } from "@supabase/supabase-js";

/** Route-level paywall check (RLS enforces the same rule in the database). */
export async function isPremium(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await supabase.from("profiles").select("subscription_status").eq("id", userId).single();
  return data?.subscription_status === "active_premium";
}
