-- Special account access lives only in the database, never in the code base.
--
-- account_access_grants: who is a super admin and who may buy the Plus test plan.
-- reserved_usernames:    handles that only their current holder may keep.
--
-- Neither table has any grant for anon or authenticated, and neither has an RLS policy,
-- so browsers cannot read or write them. Only the server (service_role) uses them.
-- To give or remove access, insert or delete rows in the Supabase dashboard (SQL editor).

create table if not exists public.account_access_grants (
  user_id uuid not null references public.profiles(id) on delete cascade,
  access text not null check (access in ('super_admin', 'plus_test_plan')),
  granted_by uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now(),
  primary key (user_id, access)
);

alter table public.account_access_grants enable row level security;
revoke all on public.account_access_grants from public, anon, authenticated;
grant all on public.account_access_grants to service_role;

create table if not exists public.reserved_usernames (
  username text primary key check (username = lower(username)),
  note text,
  created_at timestamptz not null default now()
);

alter table public.reserved_usernames enable row level security;
revoke all on public.reserved_usernames from public, anon, authenticated;
grant all on public.reserved_usernames to service_role;

-- Carry the current super admins over, and keep their handles reserved, without naming
-- any account here.
insert into public.account_access_grants (user_id, access, note)
select id, 'super_admin', 'migrated from profiles.is_super_user'
from public.profiles
where is_super_user
on conflict (user_id, access) do nothing;

insert into public.reserved_usernames (username, note)
select lower(username), 'handle of a super admin account'
from public.profiles
where is_super_user
on conflict (username) do nothing;

-- The application no longer reads this column. It stays until the new code is deployed,
-- because the code running before the deploy still selects it; a later migration drops it.
comment on column public.profiles.is_super_user is
  'Deprecated: superseded by public.account_access_grants. Not read by the application.';

-- Leftover policies from before the release hardening. They are inert today (no write
-- grants on profiles for authenticated), but must not come back to life if a grant does.
drop policy if exists "profiles_self_insert" on public.profiles;
drop policy if exists "profiles_self_update" on public.profiles;
