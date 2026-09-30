import assert from "node:assert/strict";
import { test } from "node:test";
import { dateFromNow } from "./expiry";
import { esc, renderExpiryEmailHtml, renderExpiryEmailText, expirySubject } from "@/lib/email/expiry-template";

test("dateFromNow handles month/year rollover in UTC", () => {
  assert.equal(dateFromNow(new Date("2026-12-15T23:59:00Z"), 30), "2027-01-14");
  assert.equal(dateFromNow(new Date("2026-01-31T00:00:00Z"), 30), "2026-03-02");
  assert.equal(dateFromNow(new Date("2028-02-01T12:00:00Z"), 30), "2028-03-02"); // leap year
});

const input = {
  recipientName: "Ana <script>",
  daysLeft: 30,
  dashboardUrl: "https://app.test/documents",
  contracts: [{ title: '<img src=x onerror=alert(1)> Lease "A"', vendor: "Acme & Sons", expirationDate: "2026-10-30", value: "$12,500.00", autoRenews: true, url: "https://app.test/documents/1" }],
};

test("email HTML escapes user-controlled content", () => {
  const html = renderExpiryEmailHtml(input);
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; Lease &quot;A&quot;"));
  assert.ok(html.includes("Acme &amp; Sons"));
});

test("email shows date, value, auto-renew badge and CTA", () => {
  const html = renderExpiryEmailHtml(input);
  for (const s of ["October 30, 2026", "$12,500.00", "Auto-renews", "Review contracts", "1 contract expires in 30 days"]) assert.ok(html.includes(s), s);
  assert.ok(renderExpiryEmailText(input).includes("AUTO-RENEWS"));
});

test("subject pluralises", () => {
  assert.match(expirySubject(input), /expires in 30 days/);
  assert.match(expirySubject({ ...input, contracts: [...input.contracts, ...input.contracts] }), /2 contracts expire in 30 days/);
  assert.equal(esc(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});
