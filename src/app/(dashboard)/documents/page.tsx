import { createClient } from "@/lib/supabase/server";
import { UploadDropzone } from "@/components/documents/UploadDropzone";
import { PrivacyToggle } from "@/components/ui/PrivacyToggle";
import { UpgradeButton } from "@/components/ui/UpgradeButton";
import { ExportButton } from "@/components/documents/ExportButton";
import { DocumentsTable } from "@/components/documents/DocumentsTable";
import type { DocumentRow } from "@/lib/documents";

export default async function DocumentsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const [{ data: membership }, { data: profile }, { data: documents }] = await Promise.all([
    supabase.from("organization_members").select("organization_id").eq("user_id", user!.id).limit(1).single(),
    supabase.from("profiles").select("subscription_status, strict_privacy").eq("id", user!.id).single(),
    supabase
      .from("documents")
      .select("id, title, status, created_at, expiration_date, contract_fields(field_key, extracted_value, reviewed_value)")
      .eq("contract_fields.field_key", "base_rent")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Contracts</h1>
        <p className="mt-1 text-sm text-slate-500">Upload leases and agreements; key terms are extracted automatically for review.</p>
      </header>
      <PrivacyToggle userId={user!.id} initial={profile?.strict_privacy ?? false} />
      {profile?.subscription_status === "active_premium" ? (
        membership && <UploadDropzone organizationId={membership.organization_id} />
      ) : (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50 p-8 text-center">
          <h2 className="text-lg font-semibold text-slate-900">Unlock AI contract extraction</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Premium ($499/month) lets your team upload PDFs and extract vendor, renewal, payout and currency data automatically.
            {profile?.subscription_status === "past_due" && " Your last payment failed — update billing to restore access."}
          </p>
          <UpgradeButton className="mt-4" />
        </section>
      )}
      <section aria-label="Extracted contracts">
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-700">Recent contracts</h2>
          <ExportButton />
        </div>
        <DocumentsTable documents={(documents ?? []) as unknown as DocumentRow[]} />
      </section>
    </main>
  );
}
