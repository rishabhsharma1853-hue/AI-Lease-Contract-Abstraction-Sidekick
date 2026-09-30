"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function PrivacyToggle({ userId, initial }: { userId: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const next = !on;
    setOn(next); // optimistic
    setSaving(true);
    setError(null);
    const { error } = await createClient().from("profiles").update({ strict_privacy: next }).eq("id", userId);
    if (error) {
      setOn(!next);
      setError("Could not save your setting");
    }
    setSaving(false);
  }

  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <p id="privacy-label" className="text-sm font-semibold text-slate-900">
          Strict Privacy Mode: Auto-delete files after 24 hours
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          Applies to files you upload from now on. Verbatim contract quotes are cleared as soon as extraction
          finishes, and the PDF is deleted after 24 hours. Contract name, key dates and extracted values are kept.
        </p>
        {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="privacy-label"
        disabled={saving}
        onClick={toggle}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-60 ${
          on ? "bg-emerald-600" : "bg-slate-300"}`}
      >
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${on ? "translate-x-5" : "translate-x-0.5"}`} />
      </button>
    </div>
  );
}
