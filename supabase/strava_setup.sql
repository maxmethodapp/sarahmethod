-- METHOD. Strava integration — run once in the Supabase SQL editor.
-- Single-athlete app (Sarah). Tokens are server-only; actuals are read by the app.

-- Strava tokens (never exposed to the browser: RLS on, no policies -> only Edge Functions, which use the service role, can touch it)
create table if not exists strava_tokens (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  athlete_id    bigint,
  access_token  text not null,
  refresh_token text not null,
  expires_at    bigint not null,          -- unix seconds
  updated_at    timestamptz default now()
);
alter table strava_tokens enable row level security;

-- Actuals: one completed activity per day, written by strava-sync, read by the app
create table if not exists actuals (
  day          date primary key,
  strava_id    bigint,
  sport        text,
  name         text,
  distance_km  numeric,
  moving_min   numeric,
  avg_pace_s   numeric,                   -- seconds per km
  avg_hr       numeric,
  updated_at   timestamptz default now()
);
alter table actuals enable row level security;
drop policy if exists "actuals readable" on actuals;
create policy "actuals readable" on actuals for select to authenticated using (true);
grant select on actuals to authenticated;
