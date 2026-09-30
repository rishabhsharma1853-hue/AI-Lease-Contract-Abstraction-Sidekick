import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { appUrl, getStripe, premiumLineItem } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // stripe_customer_id is not readable by end users, so use the service client.
  const admin = createServiceClient();
  const { data: profile } = await admin
    .from("profiles").select("subscription_status, stripe_customer_id").eq("id", user.id).single();
  if (profile?.subscription_status === "active_premium") {
    return NextResponse.json({ error: "Already subscribed" }, { status: 409 });
  }

  try {
    let customerId = profile?.stripe_customer_id ?? null;
    if (!customerId) {
      // Idempotency key: double-clicks / retries can't create duplicate customers.
      const customer = await getStripe().customers.create(
        { email: user.email, metadata: { supabase_user_id: user.id } },
        { idempotencyKey: `customer-${user.id}` },
      );
      customerId = customer.id;
      await admin.from("profiles").update({ stripe_customer_id: customerId }).eq("id", user.id);
    }

    const session = await getStripe().checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      client_reference_id: user.id,
      line_items: [premiumLineItem()],
      // Metadata on the subscription lets the webhook map events back to the user.
      subscription_data: { metadata: { supabase_user_id: user.id } },
      success_url: `${appUrl()}/documents?upgraded=1`,
      cancel_url: `${appUrl()}/documents?upgrade=canceled`,
    });

    return NextResponse.json({ url: session.url });
  } catch (e) {
    console.error("checkout failed", e);
    return NextResponse.json({ error: "Could not start checkout" }, { status: 502 });
  }
}
