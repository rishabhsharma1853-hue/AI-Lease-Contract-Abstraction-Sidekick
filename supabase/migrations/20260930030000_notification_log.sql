-- Ledger of outbound notification emails. The unique key is what makes the daily cron
-- idempotent: a retry, double-fire or manual re-run can never email the same contract
-- twice. Service-role only (RLS on, no policies).
create table public.notification_log (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid not null references public.documents(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  kind            text not null,                      -- 'expiry_30d'
  expiration_date date not null,                      -- part of the key: a renewed/changed date re-arms the alert
  status          text not null default 'pending' check (status in ('pending','sent','failed')),
  provider_id     text,
  error           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (document_id, kind, expiration_date)
);
create index idx_notification_log_user on public.notification_log(user_id);
create trigger trg_notification_log_updated before update on public.notification_log
  for each row execute function public.set_updated_at();
alter table public.notification_log enable row level security;
