import { STATUS_META, type DocStatus } from "@/lib/documents";

export function StatusBadge({ status }: { status: DocStatus }) {
  const { label, tone } = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${tone}`}>
      {status === "processing" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />}
      {label}
    </span>
  );
}
