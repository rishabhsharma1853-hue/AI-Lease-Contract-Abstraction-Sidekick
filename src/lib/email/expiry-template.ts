export interface ExpiringContract {
  title: string;
  vendor: string | null;
  expirationDate: string;   // YYYY-MM-DD
  value: string | null;     // pre-formatted, e.g. "$12,500.00"
  autoRenews: boolean | null;
  url: string;
}

export interface ExpiryEmailInput {
  recipientName: string | null;
  contracts: ExpiringContract[];
  daysLeft: number;
  dashboardUrl: string;
}

/** Everything interpolated into HTML goes through this — titles come from user filenames. */
export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

export function expirySubject({ contracts, daysLeft }: Pick<ExpiryEmailInput, "contracts" | "daysLeft">) {
  return contracts.length === 1
    ? `Action needed: "${contracts[0].title}" expires in ${daysLeft} days`
    : `Action needed: ${contracts.length} contracts expire in ${daysLeft} days`;
}

export function renderExpiryEmailText(i: ExpiryEmailInput): string {
  const lines = i.contracts.map((c) =>
    `- ${c.title}${c.vendor ? ` (${c.vendor})` : ""} — expires ${longDate(c.expirationDate)}${c.autoRenews ? " — AUTO-RENEWS unless cancelled" : ""}\n  ${c.url}`);
  return [
    `Hi ${i.recipientName ?? "there"},`, "",
    `${i.contracts.length === 1 ? "A contract" : `${i.contracts.length} contracts`} you uploaded will expire in ${i.daysLeft} days:`, "",
    ...lines, "",
    `Review everything in your dashboard: ${i.dashboardUrl}`, "",
    "You're receiving this because you uploaded these contracts to Lease Sidekick.",
  ].join("\n");
}

/**
 * Table-based layout with inline styles: the only approach that renders consistently
 * across Outlook, Gmail and Apple Mail. 600px wide, dark-mode safe, preheader included.
 */
export function renderExpiryEmailHtml(i: ExpiryEmailInput): string {
  const n = i.contracts.length;
  const rows = i.contracts.map((c) => `
        <tr>
          <td style="padding:16px 0;border-top:1px solid #e2e8f0;">
            <a href="${esc(c.url)}" style="font-size:15px;font-weight:600;color:#0f172a;text-decoration:none;">${esc(c.title)}</a>
            ${c.autoRenews ? `<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:11px;font-weight:600;vertical-align:middle;">Auto-renews</span>` : ""}
            <div style="margin-top:4px;font-size:13px;color:#64748b;">
              ${c.vendor ? `${esc(c.vendor)} &middot; ` : ""}Expires <strong style="color:#0f172a;">${esc(longDate(c.expirationDate))}</strong>${c.value ? ` &middot; ${esc(c.value)}` : ""}
            </div>
          </td>
        </tr>`).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light only">
  <title>${esc(expirySubject(i))}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    ${n === 1 ? esc(i.contracts[0].title) : `${n} contracts`} expire${n === 1 ? "s" : ""} in ${i.daysLeft} days — review renewal or termination options now.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="padding:0 0 16px 4px;font-size:15px;font-weight:700;color:#4338ca;">
          <span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border-radius:6px;background:#4f46e5;color:#ffffff;font-size:13px;margin-right:8px;">L</span>Lease Sidekick
        </td></tr>
        <tr><td style="background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr><td style="background:#4f46e5;padding:28px 32px;">
              <div style="font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#c7d2fe;">Contract expiry notice</div>
              <div style="margin-top:6px;font-size:26px;line-height:1.25;font-weight:700;color:#ffffff;">
                ${n === 1 ? "1 contract expires" : `${n} contracts expire`} in ${i.daysLeft} days
              </div>
            </td></tr>
            <tr><td style="padding:28px 32px 8px;font-size:15px;line-height:1.6;color:#334155;">
              Hi ${esc(i.recipientName ?? "there")},<br><br>
              ${n === 1 ? "A contract you uploaded is" : "Contracts you uploaded are"} approaching ${n === 1 ? "its" : "their"} end date.
              Decide now whether to renew, renegotiate or terminate &mdash; notice periods are often 30&ndash;90 days and
              auto-renewal clauses can lock in another term.
            </td></tr>
            <tr><td style="padding:8px 32px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}
              </table>
            </td></tr>
            <tr><td align="center" style="padding:16px 32px 32px;">
              <a href="${esc(i.dashboardUrl)}" style="display:inline-block;padding:13px 28px;border-radius:8px;background:#4f46e5;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Review contracts</a>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:20px 8px;text-align:center;font-size:12px;line-height:1.6;color:#94a3b8;">
          You're receiving this because you uploaded ${n === 1 ? "this contract" : "these contracts"} to Lease Sidekick.<br>
          Extracted dates are AI-generated &mdash; always confirm against the original agreement.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
