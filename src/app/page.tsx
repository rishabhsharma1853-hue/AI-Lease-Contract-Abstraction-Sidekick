import Link from "next/link";

// Public, static landing route. Deliberately makes no auth or database calls so `/`
// always renders, even before environment variables are configured.
export default function LandingPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <div className="mb-6 grid h-12 w-12 place-items-center rounded-xl bg-indigo-600 text-xl font-bold text-white">L</div>
      <h1 className="max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">
        Lease &amp; contract abstraction, powered by AI
      </h1>
      <p className="mt-4 max-w-xl text-lg text-slate-600">
        Upload a PDF and get vendor, renewal, payout and expiry data extracted in seconds, with alerts
        before contracts lapse.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/login"
          className="rounded-lg bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
        >
          Sign in
        </Link>
        <Link
          href="/documents"
          className="rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
        >
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
