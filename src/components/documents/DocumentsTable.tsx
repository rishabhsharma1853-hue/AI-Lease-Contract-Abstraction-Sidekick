import Link from "next/link";
import { StatusBadge } from "./StatusBadge";
import { contractValue, daysUntil, formatDate, nextAction, type DocumentRow } from "@/lib/documents";

const TH = "px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";

export function DocumentsTable({ documents }: { documents: DocumentRow[] }) {
  if (documents.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        No contracts yet. Upload your first PDF above to get started.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            <th className={TH}>File name</th>
            <th className={TH}>Upload date</th>
            <th className={TH}>Expiry date</th>
            <th className={TH}>Next action</th>
            <th className={`${TH} text-right`}>Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-sm">
          {documents.map((d) => {
            const action = nextAction(d);
            const days = daysUntil(d.expiration_date);
            return (
              <tr key={d.id} className="transition hover:bg-slate-50">
                <td className="px-4 py-3">
                  <Link href={`/documents/${d.id}`} className="font-medium text-slate-900 hover:text-indigo-600">
                    {d.title}
                  </Link>
                  <div className="mt-1"><StatusBadge status={d.status} /></div>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(d.created_at)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span className="text-slate-600">{formatDate(d.expiration_date)}</span>
                  {days !== null && days >= 0 && days <= 90 && (
                    <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700">{days}d left</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={action.urgent ? "font-medium text-red-600" : "text-slate-600"}>{action.text}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                  {contractValue(d)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
