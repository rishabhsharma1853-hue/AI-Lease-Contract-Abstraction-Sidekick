import { redirect } from "next/navigation";
import { Sidebar } from "@/components/ui/Sidebar";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: profile }, { data: membership }] = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).single(),
    supabase.from("organization_members").select("organizations(id, name)").eq("user_id", user.id).limit(1).single(),
  ]);
  const org = membership?.organizations as unknown as { id: string; name: string } | null;

  return (
    <div className="flex min-h-screen">
      <Sidebar userName={profile?.full_name ?? user.email ?? "Account"} orgName={org?.name ?? "Workspace"} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
