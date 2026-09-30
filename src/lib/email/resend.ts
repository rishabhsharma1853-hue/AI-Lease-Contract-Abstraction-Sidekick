/** Minimal Resend client (free tier: 100 emails/day, 3,000/month; 2 requests/s). */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Resend de-duplicates requests sharing a key for 24 h — a second safety net beside notification_log. */
  idempotencyKey?: string;
}

export async function sendEmail(msg: EmailMessage): Promise<{ id: string }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      ...(msg.idempotencyKey ? { "Idempotency-Key": msg.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM, // e.g. "Lease Sidekick <alerts@yourdomain.com>" (verified domain)
      to: [msg.to],
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !json.id) {
    throw Object.assign(new Error(json.message ?? `Resend error ${res.status}`), { status: res.status });
  }
  return { id: json.id };
}
