-- Data-retention / Strict Privacy Mode.
--  * profiles.strict_privacy  : user-controlled switch (applies to FUTURE uploads).
--  * documents.privacy_mode / purge_at : stamped by a trigger at insert time, never
--    trusted from the client, so the retention clock can't be skipped by a crafted insert.
--  * documents.storage_path becomes nullable: NULL + purged_at = file was deleted.
-- Raw text (source quotes) is what must not persist; metadata (title, dates, status,
-- extracted field values) is retained.

alter table public.profiles
  add column strict_privacy boolean not null default false;

grant update (strict_privacy) on public.profiles to authenticated;
grant select (strict_privacy) on public.profiles to authenticated;

alter table public.documents
  add column privacy_mode boolean     not null default false,
  add column purge_at     timestamptz,
  add column purged_at    timestamptz,
  alter column storage_path drop not null;

create index idx_documents_purge_due on public.documents(purge_at)
  where purge_at is not null and purged_at is null;

create or replace function public.apply_retention_policy()
returns trigger language plpgsql security definer set search_path = public as $$
declare is_strict boolean;
begin
  select strict_privacy into is_strict from profiles where id = new.uploaded_by;
  if coalesce(is_strict, false) then
    new.privacy_mode := true;
    new.purge_at     := now() + interval '24 hours';
  else
    new.privacy_mode := false;
    new.purge_at     := null;
  end if;
  new.purged_at := null;
  return new;
end $$;

create trigger trg_documents_retention
  before insert on public.documents
  for each row execute function public.apply_retention_policy();

-- End users may never edit retention fields on an existing document.
create or replace function public.protect_retention_fields()
returns trigger language plpgsql as $$
begin
  if auth.role() <> 'service_role' and (
       new.privacy_mode is distinct from old.privacy_mode
    or new.purge_at     is distinct from old.purge_at
    or new.purged_at    is distinct from old.purged_at) then
    raise exception 'retention fields are read-only';
  end if;
  return new;
end $$;

create trigger trg_documents_protect_retention
  before update on public.documents
  for each row execute function public.protect_retention_fields();

-- Hourly purge (Vercel Hobby cron is daily-only). Requires the pg_cron + pg_net
-- extensions (both available on Supabase free tier). Run ONCE in the SQL editor,
-- replacing the two placeholders; the secret must equal the CRON_SECRET env var:
--
--   select cron.schedule('purge-expired-documents', '0 * * * *', $$
--     select net.http_post(
--       url     := 'https://<your-app-domain>/api/cron/purge',
--       headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'));
--   $$);
