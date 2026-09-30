import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { purgeExpiredDocuments } from "@/lib/privacy";

export const runtime = "nodejs";
export const maxDuration = 60;

async function run(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await purgeExpiredDocuments(createServiceClient());
  return NextResponse.json({ ok: true, ...result });
}

export { run as GET, run as POST }; // Vercel Cron uses GET; pg_net uses POST
