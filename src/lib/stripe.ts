import Stripe from "stripe";

// Server-only. The SDK pins its own API version, so webhook payload shapes match the types.
// Created lazily: `new Stripe()` throws without a key, and `next build` imports every
// route module — a module-scope client would fail the build when the env var is absent.
let client: Stripe | undefined;
export function getStripe(): Stripe {
  return (client ??= new Stripe(process.env.STRIPE_SECRET_KEY!));
}

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

/** $499/month. Prefer a real Price (STRIPE_PRICE_ID); fall back to inline pricing for dev. */
export function premiumLineItem(): Stripe.Checkout.SessionCreateParams.LineItem {
  if (process.env.STRIPE_PRICE_ID) return { price: process.env.STRIPE_PRICE_ID, quantity: 1 };
  return {
    quantity: 1,
    price_data: {
      currency: "usd",
      unit_amount: 49900,
      recurring: { interval: "month" },
      product_data: { name: "Lease Sidekick Premium" },
    },
  };
}
