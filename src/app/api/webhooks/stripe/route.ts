import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createServiceClient } from "@/lib/supabase/server";
import { getStripe } from "@/lib/stripe";

export const runtime = "nodejs";

type ProfileStatus = "free" | "active_premium" | "past_due" | "canceled";

function mapStatus(s: Stripe.Subscription.Status): ProfileStatus {
  switch (s) {
    case "active":
    case "trialing": return "active_premium";
    case "past_due":
    case "unpaid":
    case "paused": return "past_due";
    case "canceled":
    case "incomplete_expired": return "canceled";
    default: return "free"; // "incomplete": first payment not yet confirmed
  }
}

/**
 * Re-fetches the subscription from Stripe instead of trusting the event payload.
 * Webhooks can arrive out of order or be retried; always applying the *current*
 * state makes every handler idempotent and order-safe.
 */
async function syncSubscription(subscriptionId: string) {
  const sub = await getStripe().subscriptions.retrieve(subscriptionId);
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const periodEnd = sub.items.data[0]?.current_period_end;

  const admin = createServiceClient();
  const patch = {
    subscription_status: mapStatus(sub.status),
    stripe_customer_id: customerId,
    stripe_subscription_id: sub.id,
    subscription_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
  };

  // Prefer the user id we stamped on the subscription; fall back to the customer id.
  const userId = sub.metadata?.supabase_user_id;
  const q = userId
    ? admin.from("profiles").update(patch).eq("id", userId)
    : admin.from("profiles").update(patch).eq("stripe_customer_id", customerId);
  const { data, error } = await q.select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(`No profile for subscription ${sub.id}`);
}

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature" }, { status: 400 });

  // Signature verification needs the exact raw body — do not parse as JSON first.
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(body, signature, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.mode === "subscription" && s.subscription) {
          await syncSubscription(typeof s.subscription === "string" ? s.subscription : s.subscription.id);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        await syncSubscription((event.data.object as Stripe.Subscription).id);
        break;
      }
      case "invoice.paid":
      case "invoice.payment_failed": {
        const inv = event.data.object as Stripe.Invoice;
        const sub = inv.parent?.subscription_details?.subscription;
        if (sub) await syncSubscription(typeof sub === "string" ? sub : sub.id);
        break;
      }
      default:
        break; // Ignore events we don't handle; still ack with 200.
    }
  } catch (e) {
    console.error(`stripe webhook ${event.type} failed`, e);
    // 5xx makes Stripe retry with backoff.
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
