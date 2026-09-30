import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { sendExpiryAlerts } from "@/lib/notifications/expiry";

export const runtime = "nodejs";
export const maxDuration = 60;

async function run(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    return NextResponse.json({ error: "Email provider not configured" }, { status: 500 });
  }
  try {
    const summary = await sendExpiryAlerts(createServiceClient(), {
      appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
      catchupDays: Number(process.env.EXPIRY_ALERT_CATCHUP_DAYS ?? 0),
      deadline: Date.now() + 50_000,
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("expiry-alerts failed", e);
    return NextResponse.json({ error: "Run failed" }, { status: 500 });
  }
}

export { run as GET, run as POST }; // Vercel Cron → GET; pg_net / manual → POST
