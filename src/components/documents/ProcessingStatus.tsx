export type Stage = "uploading" | "extracting" | "done" | "error";
const STEPS: { key: Stage; label: string }[] = [
  { key: "uploading", label: "Uploading" },
  { key: "extracting", label: "AI extraction" },
  { key: "done", label: "Ready for review" },
];

export interface UploadItem { id: string; name: string; stage: Stage; error?: string }

/** Three-step progress tracker for a single file. */
export function ProcessingStatus({ item }: { item: UploadItem }) {
  const current = item.stage === "error" ? -1 : STEPS.findIndex((s) => s.key === item.stage);
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="truncate text-sm font-medium">{item.name}</p>
        {item.stage === "error" && <span className="text-xs font-medium text-red-600">{item.error ?? "Failed"}</span>}
      </div>
      <ol className="flex items-center gap-2" aria-label={`Processing ${item.name}`}>
        {STEPS.map((s, i) => {
          const done = item.stage === "done" || i < current;
          const active = i === current && item.stage !== "done";
          return (
            <li key={s.key} className="flex flex-1 items-center gap-2">
              <span
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                  item.stage === "error" ? "bg-red-100 text-red-600"
                  : done ? "bg-emerald-500 text-white"
                  : active ? "animate-pulse bg-indigo-600 text-white"
                  : "bg-slate-200 text-slate-500"}`}
              >
                {done ? "✓" : i + 1}
              </span>
              <span className={`text-xs ${active ? "font-medium text-slate-900" : "text-slate-500"}`}>{s.label}</span>
              {i < STEPS.length - 1 && <span className={`h-px flex-1 ${done ? "bg-emerald-400" : "bg-slate-200"}`} />}
            </li>
          );
        })}
      </ol>
    </li>
  );
}
