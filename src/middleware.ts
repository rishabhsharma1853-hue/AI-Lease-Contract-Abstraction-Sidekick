import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(req: NextRequest) {
  // The landing page is public and must not depend on Supabase being configured.
  if (req.nextUrl.pathname === "/") return NextResponse.next();
  // Missing config must not crash every route with an opaque 500: keep /login reachable
  // and return an explicit 503 elsewhere.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    if (req.nextUrl.pathname.startsWith("/login")) return NextResponse.next();
    return new NextResponse("Service unavailable: Supabase environment variables are not configured.", { status: 503 });
  }

  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list: { name: string; value: string; options: CookieOptions }[]) => {
          res = NextResponse.next({ request: req });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user && !req.nextUrl.pathname.startsWith("/login")) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return res;
}

export const config = { // Stripe webhooks are unauthenticated by design (verified by signature in the route).
matcher: ["/((?!_next/static|_next/image|favicon.ico|api/webhooks/|api/cron/).*)"] };
