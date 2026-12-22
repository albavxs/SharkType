-- Plus streak protection: each row covers one missed day so the streak
-- survives it. Rows are written only by the server (service role) when it
-- reconciles progress; the browser can read its own rows and nothing else.

create table if not exists public.streak_freezes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  covered_at timestamptz not null,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  created_at timestamptz not null default timezone('utc'::text, now()),
  unique (user_id, covered_at)
);

create index if not exists streak_freezes_user_month_idx
  on public.streak_freezes (user_id, month);

alter table public.streak_freezes enable row level security;
revoke all on public.streak_freezes from anon, authenticated;
grant select on public.streak_freezes to authenticated;
grant all on public.streak_freezes to service_role;

drop policy if exists "streak_freezes_read_own" on public.streak_freezes;

create policy "streak_freezes_read_own"
  on public.streak_freezes
  for select
  to authenticated
  using (auth.uid() = user_id);

comment on table public.streak_freezes is
  'Plus streak freezes. Server-written only; a covered day keeps the streak without adding to it. Never part of Ranked Score.';
