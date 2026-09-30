# AI Lease & Contract Abstraction Sidekick

Secure contract/lease abstraction for corporate finance teams.
Stack: Next.js 15 · Tailwind · Supabase (Auth, Postgres, Storage) · Gemini API — all on free tiers.

## Folder layout
```
├── supabase/
│   ├── config.toml
│   └── migrations/20260930000000_init_schema.sql   # tables, RLS, storage bucket
├── src/
│   ├── middleware.ts                # auth gate
│   ├── app/
│   │   ├── (auth)/login/            # sign-in
│   │   ├── (dashboard)/documents/   # list + upload, [id] review screen
│   │   └── api/documents/[id]/extract/route.ts   # Gemini extraction endpoint
│   ├── components/{ui,documents,fields}/
│   ├── lib/
│   │   ├── supabase/{client,server}.ts
│   │   └── gemini/{schema,extract}.ts   # field catalogue + structured extraction
│   └── types/                       # generated DB types (npm run db:types)
├── docs/
├── .env.example
└── package.json, tailwind/postcss/ts/next configs
```

## Data model
`profiles` · `organizations` · `organization_members` · `documents` · `extraction_runs` ·
`contract_fields` (one row per extracted value, with confidence, source page/quote and human review) ·
`audit_log`. All tables have RLS scoped by organization membership; PDFs sit in a private
`contracts` storage bucket keyed by `<org_id>/…`.

## Setup
1. `cp .env.example .env.local` and fill in Supabase + Gemini keys.
2. Apply the migration (`supabase db push` or paste into the SQL editor).
3. `npm install && npm run dev`

## Free-tier guardrails
20 MB upload cap (Gemini inline limit), PDFs stay out of the DB, extraction runs in a
60 s serverless function, tokens/latency logged per run in `extraction_runs`.
