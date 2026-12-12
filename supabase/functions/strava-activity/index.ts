// Returns one activity's detail (stats, km splits, laps, pace/HR streams) for the run on a given day.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { day } = await req.json();
    if (!day) return json({ error: "no day" }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);

    const { data: act } = await admin.from("actuals").select("strava_id").eq("day", day).maybeSingle();
    if (!act?.strava_id) return json({ error: "no activity on that day" }, 404);

    const { data: tok } = await admin.from("strava_tokens").select("*").eq("user_id", user.id).maybeSingle();
    if (!tok) return json({ error: "not connected" }, 400);

    let access = tok.access_token;
    if (tok.expires_at * 1000 < Date.now() + 60000) {
      const rr = await fetch("https://www.strava.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: Deno.env.get("STRAVA_CLIENT_ID"),
          client_secret: Deno.env.get("STRAVA_CLIENT_SECRET"),
          grant_type: "refresh_token",
          refresh_token: tok.refresh_token,
        }),
      });
      const nt = await rr.json();
      if (!nt.access_token) return json({ error: "refresh failed" }, 400);
      access = nt.access_token;
      await admin.from("strava_tokens").update({
        access_token: nt.access_token, refresh_token: nt.refresh_token,
        expires_at: nt.expires_at, updated_at: new Date().toISOString(),
      }).eq("user_id", user.id);
    }

    const h = { Authorization: `Bearer ${access}` };
    const base = `https://www.strava.com/api/v3/activities/${act.strava_id}`;
    const [ar, sr] = await Promise.all([
      fetch(base, { headers: h }),
      fetch(`${base}/streams?keys=distance,time,velocity_smooth,heartrate,altitude,cadence&key_by_type=true`, { headers: h }),
    ]);
    const a = await ar.json();
    if (!a || !a.id) return json({ error: "activity fetch failed", detail: a }, 400);
    const s = sr.ok ? await sr.json() : {};

    // thin the streams to ~400 points
    const n = s?.distance?.data?.length || 0;
    const step = Math.max(1, Math.ceil(n / 400));
    const thin = (k: string) => (s?.[k]?.data ? s[k].data.filter((_: unknown, i: number) => i % step === 0) : null);

    return json({
      ok: true,
      activity: {
        id: a.id, name: a.name, sport: a.type, start: a.start_date_local,
        distance: a.distance, moving_time: a.moving_time, elapsed_time: a.elapsed_time,
        avg_speed: a.average_speed, max_speed: a.max_speed,
        avg_hr: a.average_heartrate ?? null, max_hr: a.max_heartrate ?? null,
        elev_gain: a.total_elevation_gain ?? null, avg_cadence: a.average_cadence ?? null,
        splits: (a.splits_metric || []).map((x: any) => ({
          km: x.split, distance: x.distance, moving_time: x.moving_time,
          avg_speed: x.average_speed, avg_hr: x.average_heartrate ?? null, elev: x.elevation_difference ?? null,
        })),
        laps: (a.laps || []).map((x: any) => ({
          name: x.name, distance: x.distance, moving_time: x.moving_time, elapsed_time: x.elapsed_time,
          avg_speed: x.average_speed, avg_hr: x.average_heartrate ?? null, max_hr: x.max_heartrate ?? null,
        })),
      },
      streams: { distance: thin("distance"), time: thin("time"), speed: thin("velocity_smooth"), hr: thin("heartrate"), alt: thin("altitude"), cad: thin("cadence") },
    });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
