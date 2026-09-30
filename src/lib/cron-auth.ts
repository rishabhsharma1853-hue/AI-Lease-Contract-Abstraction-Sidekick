import { timingSafeEqual } from "node:crypto";

/** Vercel Cron / pg_net send `Authorization: Bearer $CRON_SECRET`. Fails closed if unset. */
export function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
