-- Billing: subscription state lives on profiles and is written ONLY by the
-- Stripe webhook (service role). Premium gates the AI upload features.

create type public.subscription_status as enum ('free', 'active_premium', 'past_due', 'canceled');

alter table public.profiles
  add column subscription_status      public.subscription_status not null default 'free',
  add column stripe_customer_id       text unique,
  add column stripe_subscription_id   text unique,
  add column subscription_period_end  timestamptz;

-- SECURITY: the existing profiles_update RLS policy lets a user update their own
-- row, which would let them set subscription_status themselves. Restrict the
-- columns an end user may change; billing columns stay service-role only.
revoke update on public.profiles from authenticated, anon;
grant update (full_name, job_title, avatar_url) on public.profiles to authenticated;

-- Org co-members can read each other's profiles (profiles_select); keep Stripe ids private.
revoke select on public.profiles from authenticated, anon;
grant select (id, full_name, job_title, avatar_url, subscription_status, subscription_period_end,
              created_at, updated_at) on public.profiles to authenticated;

create or replace function public.is_premium()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                 where id = auth.uid() and subscription_status = 'active_premium');
$$;

-- Enforce the paywall in the database too: direct Storage/API calls with the anon
-- key must not bypass the route-level checks.
drop policy docs_insert on public.documents;
create policy docs_insert on public.documents for insert with check (
  uploaded_by = auth.uid()
  and public.is_premium()
  and public.has_org_role(organization_id, array['owner','admin','analyst']::public.member_role[]));

drop policy contracts_write on storage.objects;
create policy contracts_write on storage.objects for insert with check (
  bucket_id = 'contracts'
  and public.is_premium()
  and public.has_org_role(((storage.foldername(name))[1])::uuid,
      array['owner','admin','analyst']::public.member_role[]));
