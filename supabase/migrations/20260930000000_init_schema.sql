-- =============================================================================
-- AI Lease & Contract Abstraction — central schema
-- Target: Supabase free tier (Postgres 15+, 500 MB DB, 1 GB storage).
-- Design notes:
--   * Multi-tenant via organizations; every row is reachable only through
--     membership checks enforced by Row Level Security (RLS).
--   * Files live in Storage (private bucket); the DB holds metadata only.
--   * Extracted values are stored one-row-per-field so finance users can
--     review, correct, and audit each value with its source citation.
-- =============================================================================

create extension if not exists "pgcrypto";

-- ---------- Enums ------------------------------------------------------------
create type public.member_role      as enum ('owner', 'admin', 'analyst', 'viewer');
create type public.document_type    as enum ('lease', 'service_agreement', 'nda', 'msa', 'purchase_order', 'other');
create type public.document_status  as enum ('uploaded', 'queued', 'processing', 'extracted', 'in_review', 'approved', 'failed');
create type public.field_type       as enum ('text', 'date', 'currency', 'number', 'percent', 'boolean', 'duration', 'party', 'address');
create type public.review_status    as enum ('pending', 'confirmed', 'corrected', 'rejected');

-- ---------- Helpers ----------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------- Profiles (1:1 with auth.users) -----------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  job_title   text,
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

-- Auto-create a profile + personal organization on signup.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  org_id uuid;
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)));

  insert into public.organizations (name, created_by)
  values (coalesce(new.raw_user_meta_data->>'company', 'My Workspace'), new.id)
  returning id into org_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (org_id, new.id, 'owner');
  return new;
end $$;

-- ---------- Organizations & membership --------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_orgs_updated before update on public.organizations
  for each row execute function public.set_updated_at();

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            public.member_role not null default 'analyst',
  created_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index idx_org_members_user on public.organization_members(user_id);

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- RLS helper functions (security definer avoids recursive policy evaluation).
create or replace function public.is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members
                 where organization_id = org and user_id = auth.uid());
$$;

create or replace function public.has_org_role(org uuid, roles public.member_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members
                 where organization_id = org and user_id = auth.uid() and role = any(roles));
$$;

-- ---------- Documents --------------------------------------------------------
create table public.documents (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  uploaded_by      uuid not null references auth.users(id) on delete restrict default auth.uid(),
  title            text not null check (char_length(title) between 1 and 255),
  doc_type         public.document_type not null default 'lease',
  status           public.document_status not null default 'uploaded',
  storage_path     text not null unique,              -- '<org_id>/<doc_id>/<filename>'
  original_name    text not null,
  mime_type        text not null default 'application/pdf',
  size_bytes       bigint not null check (size_bytes > 0 and size_bytes <= 20971520), -- 20 MB (Gemini inline limit)
  page_count       integer check (page_count > 0),
  sha256           text,                              -- dedupe identical uploads
  counterparty     text,                              -- denormalised from fields for list views
  effective_date   date,
  expiration_date  date,
  error_message    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, sha256)
);
create index idx_documents_org_status on public.documents(organization_id, status);
create index idx_documents_expiration on public.documents(organization_id, expiration_date)
  where expiration_date is not null;
create trigger trg_documents_updated before update on public.documents
  for each row execute function public.set_updated_at();

-- ---------- Extraction runs (one per Gemini call; enables retries/cost audit) --
create table public.extraction_runs (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid not null references public.documents(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  triggered_by    uuid references auth.users(id) on delete set null default auth.uid(),
  model           text not null,                      -- e.g. 'gemini-2.5-flash'
  schema_version  text not null default 'v1',
  status          text not null default 'running' check (status in ('running','succeeded','failed')),
  prompt_tokens   integer,
  output_tokens   integer,
  latency_ms      integer,
  error_message   text,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create index idx_runs_document on public.extraction_runs(document_id, started_at desc);

-- ---------- Extracted contract fields ---------------------------------------
create table public.contract_fields (
  id               uuid primary key default gen_random_uuid(),
  document_id      uuid not null references public.documents(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  extraction_run_id uuid references public.extraction_runs(id) on delete set null,
  field_key        text not null,                     -- e.g. 'base_rent', 'renewal_option'
  label            text not null,
  field_type       public.field_type not null default 'text',
  extracted_value  jsonb,                             -- raw AI output
  reviewed_value   jsonb,                             -- human-corrected value (wins if present)
  confidence       numeric(4,3) check (confidence between 0 and 1),
  source_page      integer,
  source_quote     text,                              -- verbatim clause for audit trail
  review_status    public.review_status not null default 'pending',
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (document_id, field_key)
);
create index idx_fields_doc on public.contract_fields(document_id);
create index idx_fields_org_key on public.contract_fields(organization_id, field_key);
create trigger trg_fields_updated before update on public.contract_fields
  for each row execute function public.set_updated_at();

-- ---------- Audit log (append-only) -----------------------------------------
create table public.audit_log (
  id              bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id        uuid references auth.users(id) on delete set null,
  action          text not null,                      -- 'document.upload', 'field.correct', ...
  entity_type     text not null,
  entity_id       uuid,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index idx_audit_org_time on public.audit_log(organization_id, created_at desc);

-- =============================================================================
-- Row Level Security
-- =============================================================================
alter table public.profiles             enable row level security;
alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;
alter table public.documents            enable row level security;
alter table public.extraction_runs      enable row level security;
alter table public.contract_fields      enable row level security;
alter table public.audit_log            enable row level security;

-- profiles: own row, plus co-members can see names
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.organization_members a
    join public.organization_members b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and b.user_id = profiles.id)
);
create policy profiles_update on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- organizations
create policy orgs_select on public.organizations for select using (public.is_org_member(id));
create policy orgs_update on public.organizations for update
  using (public.has_org_role(id, array['owner','admin']::public.member_role[]));

-- memberships
create policy members_select on public.organization_members for select using (public.is_org_member(organization_id));
create policy members_manage on public.organization_members for all
  using (public.has_org_role(organization_id, array['owner','admin']::public.member_role[]))
  with check (public.has_org_role(organization_id, array['owner','admin']::public.member_role[]));

-- documents
create policy docs_select on public.documents for select using (public.is_org_member(organization_id));
create policy docs_insert on public.documents for insert with check (
  uploaded_by = auth.uid()
  and public.has_org_role(organization_id, array['owner','admin','analyst']::public.member_role[]));
create policy docs_update on public.documents for update
  using (public.has_org_role(organization_id, array['owner','admin','analyst']::public.member_role[]));
create policy docs_delete on public.documents for delete
  using (public.has_org_role(organization_id, array['owner','admin']::public.member_role[]));

-- extraction runs: readable by members; written by server (service role bypasses RLS)
create policy runs_select on public.extraction_runs for select using (public.is_org_member(organization_id));

-- contract fields: members read; analysts+ review/correct; inserts come from server
create policy fields_select on public.contract_fields for select using (public.is_org_member(organization_id));
create policy fields_update on public.contract_fields for update
  using (public.has_org_role(organization_id, array['owner','admin','analyst']::public.member_role[]));

-- audit log: admins read; append-only (no update/delete policies)
create policy audit_select on public.audit_log for select
  using (public.has_org_role(organization_id, array['owner','admin']::public.member_role[]));
create policy audit_insert on public.audit_log for insert
  with check (public.is_org_member(organization_id) and actor_id = auth.uid());

-- =============================================================================
-- Storage: private bucket; object path must start with the caller's org id
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contracts', 'contracts', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

create policy contracts_read on storage.objects for select using (
  bucket_id = 'contracts' and public.is_org_member(((storage.foldername(name))[1])::uuid));
create policy contracts_write on storage.objects for insert with check (
  bucket_id = 'contracts'
  and public.has_org_role(((storage.foldername(name))[1])::uuid,
      array['owner','admin','analyst']::public.member_role[]));
create policy contracts_delete on storage.objects for delete using (
  bucket_id = 'contracts'
  and public.has_org_role(((storage.foldername(name))[1])::uuid,
      array['owner','admin']::public.member_role[]));

-- Convenience view: the effective value of each field (human review wins).
create or replace view public.contract_fields_effective
with (security_invoker = true) as
select f.*, coalesce(f.reviewed_value, f.extracted_value) as effective_value
from public.contract_fields f;
