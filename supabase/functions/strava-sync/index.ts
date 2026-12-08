// Pulls the athlete's recent activities from Strava and upserts one row per day into `actuals`.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const TOKEN_URL = "https://www.strava.com/oauth/token";
const KEEP = ["Run", "TrailRun", "VirtualRun", "Ride", "VirtualRide"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);

    const { data: tok } = await admin.from("strava_tokens").select("*").eq("user_id", user.id).maybeSingle();
    if (!tok) return json({ error: "not connected" }, 400);

    let access = tok.access_token;
    if (tok.expires_at * 1000 < Date.now() + 60000) {
      const rr = await fetch(TOKEN_URL, {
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
      if (!nt.access_token) return json({ error: "refresh failed", detail: nt }, 400);
      access = nt.access_token;
      await admin.from("strava_tokens").update({
        access_token: nt.access_token,
        refresh_token: nt.refresh_token,
        expires_at: nt.expires_at,
        updated_at: new Date().toISOString(),
      }).eq("user_id", user.id);
    }

    const after = Math.floor((Date.now() - 45 * 864e5) / 1000);
    const ar = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100`, {
      headers: { Authorization: `Bearer ${access}` },
    });
    const acts = await ar.json();
    if (!Array.isArray(acts)) return json({ error: "activities failed", detail: acts }, 400);

    const byDay: Record<string, any> = {};
    for (const a of acts) {
      if (!KEEP.includes(a.type)) continue;
      const day = (a.start_date_local || "").slice(0, 10);
      if (!day) continue;
      const km = (a.distance || 0) / 1000;
      const min = (a.moving_time || 0) / 60;
      const row = {
        day,
        strava_id: a.id,
        sport: a.type,
        name: a.name,
        distance_km: +km.toFixed(2),
        moving_min: +min.toFixed(1),
        avg_pace_s: km ? Math.round((a.moving_time || 0) / km) : null,
        avg_hr: a.average_heartrate ? Math.round(a.average_heartrate) : null,
      };
      // keep the longest activity on each day (the main session)
      if (!byDay[day] || row.moving_min > byDay[day].moving_min) byDay[day] = row;
    }
    const rows = Object.values(byDay);
    if (rows.length) await admin.from("actuals").upsert(rows, { onConflict: "day" });
    return json({ ok: true, synced: rows.length });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
