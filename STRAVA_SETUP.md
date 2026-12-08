# Strava integration — setup (for Sol)

Single-athlete app (Sarah). Secret already set. Deploy order:

## 1. Secrets (Supabase)
Already done by Mex — confirm with `supabase secrets list`:
- `STRAVA_CLIENT_ID` = 231005
- `STRAVA_CLIENT_SECRET` = (set, never in the repo)
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

## 2. Database
Run `supabase/strava_setup.sql` in the Supabase SQL editor. Creates `strava_tokens` (server-only) and `actuals` (read by the app).

## 3. Edge Functions
```
supabase functions deploy strava-connect
supabase functions deploy strava-sync
```

## 4. Strava app settings (strava.com/settings/api)
- Authorization Callback Domain: `sarahmethod.netlify.app`

## 5. App
The page changes live on the `strava-integration` branch. Merge to `main` once 1–4 are done. A "Connect Strava" button appears in the footer; after Sarah connects once, it becomes "Sync".

## How it flows
Connect → Strava login → redirects back to /plan.html?code=… → `strava-connect` stores tokens → `strava-sync` pulls the last 45 days → one row per day in `actuals` → the app marks those days done and shows actual vs planned.

Scope requested: `activity:read_all`. Sync keeps the longest Run/Ride per day.
