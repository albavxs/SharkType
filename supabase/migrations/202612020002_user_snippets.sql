-- Practice with your own code: personal snippet library (Plus).
-- Snippets are private: only the owner can read them, they never appear in
-- profiles or the feed, and all writes go through the server (service role),
-- which checks the Plus plan, size, secrets and the 50-snippet limit.

create table if not exists public.user_snippets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  language_id text not null check (char_length(language_id) between 1 and 64),
  code text not null check (char_length(code) > 0 and octet_length(code) <= 5120),
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

create index if not exists user_snippets_user_created_idx
  on public.user_snippets (user_id, created_at desc);

-- Hard cap per user, independent of the API check.
create or replace function public.enforce_user_snippets_limit()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('user_snippets:' || new.user_id::text));
  if (select count(*) from public.user_snippets where user_id = new.user_id) >= 50 then
    raise exception 'user_snippets limit reached' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists user_snippets_limit on public.user_snippets;
create trigger user_snippets_limit
  before insert on public.user_snippets
  for each row execute function public.enforce_user_snippets_limit();

alter table public.user_snippets enable row level security;
revoke all on public.user_snippets from anon, authenticated;
grant select on public.user_snippets to authenticated;
grant all on public.user_snippets to service_role;

drop policy if exists "user_snippets_read_own" on public.user_snippets;

create policy "user_snippets_read_own"
  on public.user_snippets
  for select
  to authenticated
  using (auth.uid() = user_id);

comment on table public.user_snippets is
  'Private user-owned practice snippets (Plus). Server-written only; owner-readable via RLS; never public and never ranked.';
