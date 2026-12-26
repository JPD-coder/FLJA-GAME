// Fantasy League Jai Alai: relay for online two-player matches.
// Each player keeps one WebSocket open at /ws and sends a small JSON object ({ fl: {...} }) describing their side
// of the match. Whatever a player sends is passed to everyone else using the same four-letter game code.
// Matches are not stored: a match lives only while both players are connected. The play counter below keeps daily totals only.
// It also takes the answers from the game's tester feedback form (see "tester feedback" below)
// and the photos sent with a custom avatar request (see "custom avatar requests" below).
import { mkdirSync, unlinkSync } from "node:fs";

type Data = { id: string; code: string | null; win: number; count: number };

const clients = new Set<any>();
let nextId = 1;

function roomSend(from: any, msg: unknown) {
  const text = JSON.stringify(msg);
  for (const c of clients) {
    if (c !== from && c.data.code && c.data.code === from.data.code) {
      try { c.send(text); } catch (e) { /* that player is gone */ }
    }
  }
}

const cors = { "access-control-allow-origin": "*" };

// ---------------------------------------------------------------- play counter
// The game sends an anonymous ping to /t when the page opens, when a match starts and when one ends.
// Totals are kept per day in one small JSON file on the volume mounted at /data, and shown at /stats?key=...
// A "player" is a random id saved in that person's browser: no names, emails, photos or IP addresses are kept.
const FILE = (Bun.env.STATS_DIR || "/data") + "/stats.json";
const KEY = Bun.env.STATS_KEY || "";
type Day = Record<string, number>;
type Stats = { days: Record<string, Day>; users: Record<string, string>; epoch?: string; first?: Record<string, string>; cohort?: Record<string, Day>; tz?: Record<string, number>; ads?: Record<string, Day> };
let stats: Stats = { days: {}, users: {} };
try { const f = Bun.file(FILE); if (await f.exists()) { const j = await f.json(); if (j && j.days && j.users) stats = j; } } catch (e) { console.log("stats: starting empty", String(e)); }
// STATS_PAUSED=1 holds the counter (nothing is recorded) until launch. A new STATS_EPOCH starts the counter again from zero; the old totals are kept in a backup file.
const PAUSED = (Bun.env.STATS_PAUSED || "") === "1", EPOCH = Bun.env.STATS_EPOCH || "";
if (EPOCH && stats.epoch !== EPOCH) {
  if (Object.keys(stats.days).length) { try { await Bun.write(FILE.replace(/\.json$/, "") + "-before-" + (stats.epoch || "start").replace(/[^A-Za-z0-9_-]/g, "") + "-" + Date.now() + ".json", JSON.stringify(stats)); } catch (e) { console.log("stats: backup failed", String(e)); } }
  stats = { days: {}, users: {}, epoch: EPOCH, first: {}, cohort: {}, tz: {}, ads: {} }; try { await Bun.write(FILE, JSON.stringify(stats)); } catch (e) { console.log("stats: could not save", String(e)); }
  console.log("stats: started again from zero for " + EPOCH);
}
let dirty = false, saving: any = null;
function save() {
  dirty = true;
  if (saving) return;
  saving = setTimeout(async () => {
    saving = null; if (!dirty) return; dirty = false;
    try { await Bun.write(FILE, JSON.stringify(stats)); } catch (e) { console.log("stats: could not save", String(e)); }
  }, 3000);
}
const EVENTS: Record<string, 1> = { visit: 1, start: 1, end: 1, bye: 1, ad: 1, adtap: 1, checkout: 1, champ: 1, school: 1, "3dfail": 1 };
const MODES: Record<string, string> = { aerial: "Professional", side: "Amateur", vintage: "90s Throwback", retro: "80s Retro", sixties: "Vintage", table: "Cocktail Table", "4d": "Professional 360\u00b0", "3d": "3D View" };
const GAMES: Record<string, string> = { league: "League Play", champ: "Fantasy League Championship", world: "World Cup Play", cup: "World Cup Championships", dania: "Dania Beach Invitational", hvp: "Hoots vs Peaks", promo: "Promo game" };
const DEVS: Record<string, 1> = { phone: 1, tablet: 1, desktop: 1 };
const SPONSORS = ["Silver Palm Capital", "rewyld", "Rewyld", "Open Book", "My Doctor's Choice", "KAZAISU", "The Casino at Dania Beach"];
const dayDiff = (a: string, b: string) => Math.round((new Date(b + "T12:00:00Z").getTime() - new Date(a + "T12:00:00Z").getTime()) / 86400000);
const TAGS: Record<string, 1> = { singles: 1, doubles: 1, league: 1, world: 1, cpu: 1, online: 1, local: 1 };
const seen = new Map<string, { t: number; n: number }>();          // light flood guard per browser id
function today() { return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10); }   // days roll over at midnight US Eastern (standard time)
function record(q: URLSearchParams) {
  if (PAUSED) return;                                                // held until launch
  const e = q.get("e") || "", u = (q.get("u") || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  if (!EVENTS[e] || u.length < 6) return;
  const now = Date.now(), s = seen.get(u);
  if (s && now - s.t < 60000) { if (++s.n > 40) return; } else { if (seen.size > 20000) seen.clear(); seen.set(u, { t: now, n: 1 }); }
  const d = today(), day = stats.days[d] || (stats.days[d] = {});
  const add = (k: string, v = 1) => { day[k] = (day[k] || 0) + v; };
  const first = stats.first || (stats.first = {}), cohort = stats.cohort || (stats.cohort = {}), tzs = stats.tz || (stats.tz = {}), ads = stats.ads || (stats.ads = {});
  const num = (k: string, max: number) => { const v = Math.round(Number(q.get(k))); return isFinite(v) && v > 0 ? Math.min(v, max) : 0; };
  add(e);
  if (stats.users[u] !== d) {                                       // first ping from this browser today
    const isNew = !stats.users[u];
    if (isNew) {
      add("newPlayers");
      if (Object.keys(first).length < 300000) first[u] = d;
      const c = cohort[d] || (cohort[d] = {}); c.n = (c.n || 0) + 1;   // a new cohort member
      const tz = String(q.get("tz") || "").replace(/[^A-Za-z0-9_\/+-]/g, "").slice(0, 40) || "Unknown"; if (tzs[tz] || Object.keys(tzs).length < 400) tzs[tz] = (tzs[tz] || 0) + 1;
    } else if (first[u]) {                                          // a returning player: which day after their first visit is this?
      const k = dayDiff(first[u], d), c = cohort[first[u]];
      if (c) { if (k === 1) c.d1 = (c.d1 || 0) + 1; if (k === 7) c.d7 = (c.d7 || 0) + 1; if (k === 30) c.d30 = (c.d30 || 0) + 1; if (k >= 1 && k <= 7) c.w1 = (c.w1 || 0) + 1; }
    }
    if (Object.keys(stats.users).length < 300000 || stats.users[u]) stats.users[u] = d;
    add("players");
    const dv = String(q.get("dv") || ""); if (DEVS[dv]) add("dev_" + dv);
  }
  if (e === "start") {
    for (const k of (q.get("k") || "").split(".")) if (TAGS[k]) add("start_" + k);
    const m = String(q.get("m") || ""), g = String(q.get("g") || ""), lv = String(q.get("lv") || "");
    if (MODES[m]) add("mode_" + m); if (GAMES[g]) add("game_" + g); if (lv === "easy" || lv === "normal" || lv === "hard") add("lv_" + lv);
  }
  if (e === "end") { const sec = num("s", 7200); if (sec) { add("matchSec", sec); add("matchN"); } }
  if (e === "bye") { const sec = num("s", 14400); if (sec) { add("sessSec", sec); add("sessN"); } }
  if (e === "ad" || e === "adtap") { const n = String(q.get("n") || ""); const nm = SPONSORS.find((x) => x.toLowerCase() === n.toLowerCase()); if (nm) { const key = nm === "rewyld" ? "Rewyld" : nm; const a = ads[key] || (ads[key] = {}); a[e === "ad" ? "shown" : "tapped"] = (a[e === "ad" ? "shown" : "tapped"] || 0) + 1; } }
  if (e === "checkout") { const p = String(q.get("p") || ""); if (p === "skin" || p === "adfree") add("chk_" + p); }
  save();
}
const esc = (s: unknown) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" } as any)[c]);
// ---------------------------------------------------------------- revenue (live Stripe payments only; test-mode purchases are left out)
const AF_MONTHLY = Number(Bun.env.ADFREE_MONTHLY || 1.99), SKIN_EACH = Number(Bun.env.SKIN_EACH || 7.99);
function revenueNumbers() {
  const live = (sess: string) => /^cs_live_/.test(sess);
  const afLive = Object.entries(af.codes).filter(([code]) => Object.entries(af.sessions).some(([se, c]) => c === code && live(se))).map(([, c]) => c);
  const skLive = Object.values(sk.codes).filter((c) => live(c.session));
  const skinRev = skLive.reduce((a, c: any) => a + (typeof c.amt === "number" && c.amt > 0 ? c.amt / 100 : SKIN_EACH), 0);
  let afRev = 0; for (const c of afLive) { const start = new Date(c.at).getTime(), end = c.until && !AF_LIVE.has(c.status) ? c.until : Date.now(); afRev += Math.max(1, Math.ceil((end - start) / (30.44 * 86400000))) * AF_MONTHLY; }
  const payers = new Set([...afLive.map((c) => c.email || c.cust || c.sub), ...skLive.map((c) => c.email || c.session)]).size;
  return { total: afRev + skinRev, af: afRev, sk: skinRev, active: afLive.filter((c) => AF_LIVE.has(c.status)).length, skins: skLive.length, payers };
}
function revenueHtml() {
  const month = (iso: string) => new Date(new Date(iso).getTime() - 5 * 3600 * 1000).toISOString().slice(0, 7);
  const live = (sess: string) => /^cs_live_/.test(sess);
  const afLive = Object.entries(af.codes).filter(([code]) => Object.entries(af.sessions).some(([se, c]) => c === code && live(se))).map(([, c]) => c);
  const skLive = Object.values(sk.codes).filter((c) => live(c.session));
  const months = new Set<string>();
  afLive.forEach((c) => months.add(month(c.at))); skLive.forEach((c) => months.add(month(c.at)));
  const nowM = month(new Date().toISOString()); months.add(nowM);
  const list = [...months].sort().reverse();
  const usd = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let totAll = 0, totAf = 0, totSk = 0;
  const rows = list.map((m) => {
    const start = new Date(m + "-01T05:00:00Z").getTime(), end = new Date(new Date(start).setUTCMonth(new Date(start).getUTCMonth() + 1)).getTime();
    const paying = afLive.filter((c) => new Date(c.at).getTime() < end && (AF_LIVE.has(c.status) || (c.until || 0) >= start)).length;   // ad-free plans paid for in that month
    const newSubs = afLive.filter((c) => month(c.at) === m).length;
    const skins = skLive.filter((c) => month(c.at) === m);
    const skinRev = skins.reduce((a, c: any) => a + (typeof c.amt === "number" ? c.amt / 100 : SKIN_EACH), 0), afRev = paying * AF_MONTHLY;
    totAf += afRev; totSk += skinRev; totAll += afRev + skinRev;
    return `<tr><th>${esc(m)}</th><td>${newSubs}</td><td>${paying}</td><td>${usd(afRev)}</td><td>${skins.length}</td><td>${usd(skinRev)}</td><td><b>${usd(afRev + skinRev)}</b></td></tr>`;
  }).join("");
  const active = afLive.filter((c) => AF_LIVE.has(c.status)).length;
  const card = (label: string, v: string, sub = "") => `<div class="c"><b>${v}</b><span>${label}</span>${sub ? `<i>${sub}</i>` : ""}</div>`;
  return `<h2>Revenue</h2><div class="g">${card("Total revenue", usd(totAll), "ad-free + skins, all time")}${card("Ad-free monthly", usd(active * AF_MONTHLY), active + " active at " + usd(AF_MONTHLY) + "/mo")}${card("Ad-free collected", usd(totAf), "all time (estimate)")}${card("Skins", usd(totSk), skLive.length + " sold")}</div>
<div class="w" style="margin-bottom:22px"><table><thead><tr><th>Month</th><th>New ad-free</th><th>Ad-free paying</th><th>Ad-free revenue</th><th>Skins sold</th><th>Skin revenue</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>
<p style="margin-top:-12px">Live Stripe payments only. Ad-free revenue counts each plan paid for in a month at ${usd(AF_MONTHLY)}; skin revenue uses the amount Stripe charged (${usd(SKIN_EACH)} for sales recorded before amounts were kept). Before Stripe fees and taxes.</p>`;
}
function statsSummary() {
  const days = Object.keys(stats.days).sort(), tot: Day = {};
  for (const d of days) for (const k in stats.days[d]) tot[k] = (tot[k] || 0) + stats.days[d][k];
  const t = today(), within = (n: number) => Object.values(stats.users).filter((d) => dayDiff(d, t) < n).length;
  const dau = (stats.days[t] && stats.days[t].players) || 0, wau = within(7), mau = within(30);
  const last30 = days.filter((d) => dayDiff(d, t) < 30), avgDau = last30.length ? last30.reduce((a, d) => a + (stats.days[d].players || 0), 0) / last30.length : 0;
  const rev = revenueNumbers(), playerDays = tot.players || 0;
  const cohorts = Object.entries(stats.cohort || {}).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const ret = (k: "d1" | "d7" | "d30", lag: number) => { let n = 0, r = 0; for (const [d, c] of cohorts) if (dayDiff(d, t) >= lag) { n += c.n || 0; r += c[k] || 0; } return n ? r / n : null; };
  const players = Object.keys(stats.users).length;
  return {
    players, visits: tot.visit || 0, matchesStarted: tot.start || 0, matchesFinished: tot.end || 0,
    dau, wau, mau, avgDau30: avgDau, stickiness: mau ? avgDau / mau : null,
    avgSessionMin: tot.sessN ? tot.sessSec / tot.sessN / 60 : null, sessionsPerPlayerDay: playerDays ? (tot.sessN || 0) / playerDays : null,
    avgMatchMin: tot.matchN ? tot.matchSec / tot.matchN / 60 : null, finishRate: tot.start ? (tot.end || 0) / tot.start : null,
    retentionD1: ret("d1", 1), retentionD7: ret("d7", 7), retentionD30: ret("d30", 30),
    revenueTotal: rev.total, revenueAdFree: rev.af, revenueSkins: rev.sk, adFreeActive: rev.active, mrr: rev.active * AF_MONTHLY, skinsSold: rev.skins,
    arpdau: playerDays ? rev.total / playerDays : null, arppu: rev.payers ? rev.total / rev.payers : null, payers: rev.payers,
    payerRate: players ? rev.payers / players : null,
    checkoutsSkin: tot.chk_skin || 0, checkoutsAdFree: tot.chk_adfree || 0, totals: tot, cohorts, days,
  };
}
function statsPage() {
  const S = statsSummary(), tot = S.totals, days = S.days.slice().reverse();
  const n = (o: Day, k: string) => (o[k] || 0).toLocaleString("en-US"), fmt = (v: number) => Math.round(v).toLocaleString("en-US");
  const pct = (v: number | null) => (v == null ? "\u2013" : (v * 100).toFixed(1) + "%"), min = (v: number | null) => (v == null ? "\u2013" : v.toFixed(1) + " min");
  const usd = (v: number | null) => (v == null ? "\u2013" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const card = (label: string, v: string, sub = "") => `<div class="c"><b>${v}</b><span>${label}</span>${sub ? `<i>${sub}</i>` : ""}</div>`;
  const share = (pre: string, names: Record<string, string>) => {
    const rows = Object.keys(names).map((k) => [names[k], tot[pre + k] || 0] as [string, number]).filter((r) => r[1] > 0).sort((a, b) => b[1] - a[1]);
    const all = rows.reduce((a, r) => a + r[1], 0);
    return rows.length ? rows.map((r) => `<tr><th>${esc(r[0])}</th><td>${r[1].toLocaleString("en-US")}</td><td>${pct(all ? r[1] / all : null)}</td></tr>`).join("") : `<tr><th>None yet</th><td></td><td></td></tr>`;
  };
  const tzRows = Object.entries(stats.tz || {}).sort((a, b) => b[1] - a[1]).slice(0, 20), tzAll = Object.values(stats.tz || {}).reduce((a, v) => a + v, 0);
  const region = (tz: string) => { const r = tz.split("/")[0]; return r === "America" ? "Americas" : r; };
  const regs: Record<string, number> = {}; for (const [tz, v] of Object.entries(stats.tz || {})) regs[region(tz)] = (regs[region(tz)] || 0) + v;
  const adRows = Object.entries(stats.ads || {}).map(([k, a]) => `<tr><th>${esc(k)}</th><td>${(a.shown || 0).toLocaleString("en-US")}</td><td>${(a.tapped || 0).toLocaleString("en-US")}</td><td>${pct(a.shown ? (a.tapped || 0) / a.shown : null)}</td></tr>`).join("");
  const cohRows = S.cohorts.slice(0, 60).map(([d, c]) => `<tr><th>${esc(d)}</th><td>${c.n || 0}</td><td>${c.d1 || 0} (${pct(c.n ? (c.d1 || 0) / c.n : null)})</td><td>${c.d7 || 0} (${pct(c.n ? (c.d7 || 0) / c.n : null)})</td><td>${c.d30 || 0} (${pct(c.n ? (c.d30 || 0) / c.n : null)})</td></tr>`).join("");
  const cols = ["visit", "players", "newPlayers", "start", "end", "sessN", "dev_phone", "dev_tablet", "dev_desktop", "chk_adfree", "chk_skin"];
  const heads = ["Visits", "Players", "New players", "Matches started", "Matches finished", "Sessions", "Phone", "Tablet", "Desktop", "Ad-free checkouts", "Skin checkouts"];
  const rows = days.slice(0, 120).map((d) => `<tr><th>${esc(d)}</th>${cols.map((k) => `<td>${n(stats.days[d], k)}</td>`).join("")}<td>${min(stats.days[d].sessN ? stats.days[d].sessSec / stats.days[d].sessN / 60 : null)}</td></tr>`).join("");
  const tbl = (h: string[], body: string) => `<div class="w"><table><thead><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  const none = (k: number) => `<tr><th>None yet</th>${"<td></td>".repeat(k)}</tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Fantasy League Jai Alai stats</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}
h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 18px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:22px}
.c{background:#14161b;border:1px solid #262a33;border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:2px}
.c b{font-size:26px;font-variant-numeric:tabular-nums}.c span{color:#9a9da6;font-size:12px;letter-spacing:.08em;text-transform:uppercase}.c i{color:#c9a55c;font-style:normal;font-size:12px}
.w{overflow-x:auto;border:1px solid #262a33;border-radius:8px;margin-bottom:22px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:8px 12px;text-align:right;white-space:nowrap;border-bottom:1px solid #1d2027}th:first-child{text-align:left}thead th{color:#9a9da6;font-size:12px;letter-spacing:.06em;text-transform:uppercase;font-weight:600}
h2{font-size:15px;margin:0 0 8px;color:#c9a55c;letter-spacing:.08em;text-transform:uppercase}.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:0 16px}a{color:#c9a55c}
</style></head><body><h1>Fantasy League Jai Alai</h1><p>Anonymous play counter (no names, emails or IP addresses). Online right now: ${clients.size}. Days are US Eastern.${PAUSED ? ' <b style="color:#ff6b6b">Counting is on hold until launch: nothing is recorded yet.</b>' : ""} Export for a buyer's data room: <a href="/stats.csv?key=${encodeURIComponent(KEY)}">daily CSV</a> \u00b7 <a href="/stats.json?key=${encodeURIComponent(KEY)}">JSON</a></p>
<h2>Players</h2><div class="g">${card("Players (all time)", fmt(S.players), "unique browsers")}${card("Daily active", fmt(S.dau), "today")}${card("Weekly active", fmt(S.wau), "last 7 days")}${card("Monthly active", fmt(S.mau), "last 30 days")}${card("Stickiness", pct(S.stickiness), "avg daily \u00f7 monthly")}${card("Visits", n(tot, "visit"))}</div>
<h2>Retention</h2><div class="g">${card("Day 1", pct(S.retentionD1), "came back the next day")}${card("Day 7", pct(S.retentionD7), "came back a week later")}${card("Day 30", pct(S.retentionD30), "came back a month later")}</div>
<h2>Engagement</h2><div class="g">${card("Avg session", min(S.avgSessionMin), "time on the page per visit")}${card("Sessions per player", S.sessionsPerPlayerDay == null ? "\u2013" : S.sessionsPerPlayerDay.toFixed(2), "per active day")}${card("Matches started", n(tot, "start"))}${card("Matches finished", n(tot, "end"), pct(S.finishRate) + " finish rate")}${card("Avg match", min(S.avgMatchMin))}</div>
${revenueHtml()}
<h2>Monetization</h2><div class="g">${card("Revenue per daily player", usd(S.arpdau), "ARPDAU")}${card("Revenue per payer", usd(S.arppu), "ARPPU")}${card("Paying players", fmt(S.payers), pct(S.payerRate) + " of players")}${card("Ad-free checkouts opened", fmt(S.checkoutsAdFree))}${card("Skin checkouts opened", fmt(S.checkoutsSkin))}</div>
<div class="two"><div><h2>Modes played</h2>${tbl(["Mode", "Matches", "Share"], share("mode_", MODES))}</div><div><h2>Games played</h2>${tbl(["Game", "Matches", "Share"], share("game_", GAMES))}</div>
<div><h2>Devices</h2>${tbl(["Device", "Player-days", "Share"], share("dev_", { phone: "Phone", tablet: "Tablet", desktop: "Desktop" }))}</div><div><h2>Difficulty</h2>${tbl(["Level", "Matches", "Share"], share("lv_", { easy: "Easy", normal: "Normal", hard: "Hard" }))}</div>
<div><h2>Regions (new players)</h2>${tbl(["Region", "Players", "Share"], Object.entries(regs).sort((a, b) => b[1] - a[1]).map(([r, v]) => `<tr><th>${esc(r)}</th><td>${v}</td><td>${pct(tzAll ? v / tzAll : null)}</td></tr>`).join("") || none(2))}</div>
<div><h2>Top time zones</h2>${tbl(["Time zone", "Players", "Share"], tzRows.map(([z, v]) => `<tr><th>${esc(z)}</th><td>${v}</td><td>${pct(tzAll ? v / tzAll : null)}</td></tr>`).join("") || none(2))}</div></div>
<h2>Sponsor pop-ups</h2>${tbl(["Sponsor", "Shown", "Tapped", "Tap rate"], adRows || none(3))}
<h2>Retention by first day</h2>${tbl(["First played", "New players", "Day 1", "Day 7", "Day 30"], cohRows || none(4))}
<h2>By day</h2>${tbl(["Day", ...heads, "Avg session"], rows || none(cols.length + 1))}</body></html>`;
}
function statsCsv() {
  const cols = ["visit", "players", "newPlayers", "start", "end", "matchSec", "matchN", "sessSec", "sessN", "dev_phone", "dev_tablet", "dev_desktop", "chk_adfree", "chk_skin", ...Object.keys(MODES).map((m) => "mode_" + m), ...Object.keys(GAMES).map((g) => "game_" + g)];
  const lines = ["day," + cols.join(",") + ",cohort_new,d1,d7,d30"];
  for (const d of Object.keys(stats.days).sort()) { const c = (stats.cohort || {})[d] || {}; lines.push(d + "," + cols.map((k) => stats.days[d][k] || 0).join(",") + "," + [c.n || 0, c.d1 || 0, c.d7 || 0, c.d30 || 0].join(",")); }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------- tester feedback
// The game's feedback form posts one small JSON object to /feedback: the tester's name and their answers.
// Answers are kept in one JSON file on the same volume, and shown at /feedback?key=... (and as a spreadsheet at /feedback.csv?key=...).
// Nothing else is kept: no email, no IP address, no browser details.
const FB_FILE = (Bun.env.STATS_DIR || "/data") + "/feedback.json";
const FB_KEYS = ["name", "device", "start", "stuck", "modes", "setting", "favorite", "move", "serve", "glitch", "music", "pay", "more"];
const FB_HEAD = ["Name", "Device", "Clear how to start?", "Where they got stuck", "Modes played", "Favorite game setting", "Favorite mode", "Movement", "Serve and throw clear?", "Glitches", "Music worked?", "Free with ads or $0.99 ad-free?", "Additional thoughts"];
let feedback: Record<string, string>[] = [];
try { const f = Bun.file(FB_FILE); if (await f.exists()) { const j = await f.json(); if (Array.isArray(j)) feedback = j; } } catch (e) { console.log("feedback: starting empty", String(e)); }
let fbWin = 0, fbCount = 0;
async function addFeedback(req: Request): Promise<boolean> {
  let t = ""; try { t = await req.text(); } catch (e) { return false; }
  if (!t || t.length > 8000) return false;
  let j: any; try { j = JSON.parse(t); } catch (e) { return false; }
  if (!j || typeof j !== "object") return false;
  const row: Record<string, string> = { at: new Date().toISOString() };
  for (const k of FB_KEYS) row[k] = String(j[k] === undefined || j[k] === null ? "" : j[k]).replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, k === "name" ? 80 : 1500).trim();
  if (!row.name) return false;
  const min = Math.floor(Date.now() / 60000); if (min !== fbWin) { fbWin = min; fbCount = 0; }
  if (++fbCount > 30 || feedback.length >= 5000) return false;           // light flood guard
  feedback.push(row);
  try { await Bun.write(FB_FILE, JSON.stringify(feedback)); } catch (e) { console.log("feedback: could not save", String(e)); return false; }
  return true;
}
function when(iso: string) { try { return new Date(new Date(iso).getTime() - 5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " "); } catch (e) { return iso; } }
function feedbackCsv() {
  const q = (v: unknown) => '"' + String(v === undefined ? "" : v).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  return [["When (US Eastern)"].concat(FB_HEAD).map(q).join(",")].concat(feedback.map((r) => [when(r.at)].concat(FB_KEYS.map((k) => r[k])).map(q).join(","))).join("\r\n");
}
function feedbackPage(key: string) {
  const rows = feedback.slice().reverse().map((r) => `<article><header><b>${esc(r.name)}</b><span>${esc(when(r.at))} &middot; ${esc(r.device || "device not given")}</span></header><dl>${FB_KEYS.slice(2).map((k, i) => r[k] ? `<dt>${FB_HEAD[i + 2]}</dt><dd>${esc(r[k])}</dd>` : "").join("")}</dl></article>`).join("");
  const tally = (k: string) => { const c: Record<string, number> = {}; for (const r of feedback) for (const v of String(r[k] || "").split(", ")) if (v) c[v] = (c[v] || 0) + 1; return Object.keys(c).sort((a, b) => c[b] - c[a]).map((v) => `${esc(v)}: <b>${c[v]}</b>`).join(" &nbsp; ") || "no answers yet"; };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Fantasy League Jai Alai feedback</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}
main{max-width:860px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 16px}a{color:#c9a55c}
.t{background:#14161b;border:1px solid #262a33;border-radius:8px;padding:12px 14px;margin-bottom:18px}.t div{padding:3px 0;color:#c8cad0}.t i{font-style:normal;color:#9a9da6;font-size:12px;letter-spacing:.06em;text-transform:uppercase;display:inline-block;min-width:150px}
article{background:#14161b;border:1px solid #262a33;border-radius:8px;padding:14px;margin-bottom:12px}header{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;margin-bottom:8px}header b{font-size:17px;color:#c9a55c}header span{color:#9a9da6;font-size:13px}
dl{margin:0;display:grid;grid-template-columns:minmax(120px,200px) 1fr;gap:5px 14px}dt{color:#9a9da6;font-size:13px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:560px){dl{grid-template-columns:1fr}dd{margin-bottom:6px}}
</style></head><body><main><h1>Tester feedback</h1><p>${feedback.length} response${feedback.length === 1 ? "" : "s"}, newest first. Times are US Eastern. <a href="/feedback.csv?key=${encodeURIComponent(key)}">Download as a spreadsheet (CSV)</a></p>
<div class="t"><div><i>Favorite setting</i> ${tally("setting")}</div><div><i>Favorite mode</i> ${tally("favorite")}</div><div><i>Movement</i> ${tally("move")}</div><div><i>Clear to start</i> ${tally("start")}</div><div><i>Ads or pay</i> ${tally("pay")}</div></div>
${rows || "<p>No feedback yet.</p>"}</main></body></html>`;
}

// ---------------------------------------------------------------- custom avatar requests
// The game's Your Avatar form posts a name, a way to reach the player and two head shots (front and side) to /avatar.
// The two photos are kept as JPEG files on the volume, in /data/avatars. Only the owner can open them, at /avatars?key=...
const AV_DIR = (Bun.env.STATS_DIR || "/data") + "/avatars";
const AV_FILE = AV_DIR + "/requests.json";
type Av = { id: string; at: string; name: string; contact: string };
let avatars: Av[] = [];
try { mkdirSync(AV_DIR, { recursive: true }); const f = Bun.file(AV_FILE); if (await f.exists()) { const j = await f.json(); if (Array.isArray(j)) avatars = j; } } catch (e) { console.log("avatars: starting empty", String(e)); }
let avWin = 0, avCount = 0;
function jpeg(v: unknown): Buffer | null {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(v || ""));
  if (!m || m[1].length > 1000000) return null;                        // each photo at most about 750 KB
  const b = Buffer.from(m[1], "base64");
  if (b.length < 1500 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  return b;
}
async function addAvatar(req: Request): Promise<string> {
  if (Number(req.headers.get("content-length") || 0) > 2200000) return "";
  let t = ""; try { t = await req.text(); } catch (e) { return ""; }
  if (!t || t.length > 2200000) return "";
  let j: any; try { j = JSON.parse(t); } catch (e) { return ""; }
  if (!j || typeof j !== "object") return "";
  const clean = (v: unknown, n: number) => String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001f]/g, " ").slice(0, n).trim();
  const name = clean(j.name, 80), contact = clean(j.contact, 120), front = jpeg(j.front), side = jpeg(j.side);
  if (!name || !contact || !front || !side) return "";
  const min = Math.floor(Date.now() / 60000); if (min !== avWin) { avWin = min; avCount = 0; }
  if (++avCount > 8 || avatars.length >= 800) return "";                 // light flood guard, and a cap on stored requests
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  try {
    await Bun.write(AV_DIR + "/" + id + "-front.jpg", front);
    await Bun.write(AV_DIR + "/" + id + "-side.jpg", side);
    avatars.push({ id, at: new Date().toISOString(), name, contact });
    await Bun.write(AV_FILE, JSON.stringify(avatars));
  } catch (e) { console.log("avatars: could not save", String(e)); return ""; }
  return id;
}
const AV_ID = /^[a-z0-9]{8,20}$/;
async function delAvatar(id: string) {
  if (!AV_ID.test(id)) return;
  avatars = avatars.filter((a) => a.id !== id);
  for (const v of ["front", "side"]) { try { unlinkSync(AV_DIR + "/" + id + "-" + v + ".jpg"); } catch (e) { /* already gone */ } }
  try { await Bun.write(AV_FILE, JSON.stringify(avatars)); } catch (e) { console.log("avatars: could not save", String(e)); }
}
function avatarsPage(key: string) {
  const k = encodeURIComponent(key);
  const pic = (a: Av, v: string, label: string) => `<a href="/avatar-photo?key=${k}&id=${a.id}&v=${v}&dl=1"><img src="/avatar-photo?key=${k}&id=${a.id}&v=${v}" alt="${label}" loading="lazy"><span>${label} &middot; download</span></a>`;
  const rows = avatars.slice().reverse().map((a) => `<article><header><b>${esc(a.name)}</b><span>${esc(when(a.at))} &middot; ${esc(a.contact)}</span><span>Request ${a.id}</span></header><div class="p">${pic(a, "front", "Front")}${pic(a, "side", "Side")}</div><form method="post" action="/avatar-delete?key=${k}&id=${a.id}"><button>Delete this request and its photos</button></form></article>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Fantasy League Jai Alai avatar requests</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}
main{max-width:860px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 16px}a{color:#c9a55c}
article{background:#14161b;border:1px solid #262a33;border-radius:8px;padding:14px;margin-bottom:12px}header{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;margin-bottom:10px}header b{font-size:17px;color:#c9a55c}header span{color:#9a9da6;font-size:13px;overflow-wrap:anywhere}
.p{display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:520px}.p a{display:flex;flex-direction:column;gap:4px;font-size:13px;text-decoration:none}.p img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;background:#000}
button{margin-top:12px;background:none;border:1px solid #5a2a2a;color:#e08a8a;border-radius:6px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer}
</style></head><body><main><h1>Avatar requests</h1><p>${avatars.length} request${avatars.length === 1 ? "" : "s"}, newest first. Times are US Eastern. The request number also appears on the Stripe payment as the reference, so you can match a payment to its photos.</p>
${rows || "<p>No avatar requests yet.</p>"}</main></body></html>`;
}

// ---------------------------------------------------------------- expansion teams (Fantasy League Championship)
// An owner's team is stored here under its share code, so another player can enter the code and play as that team.
// Every tournament played with a code is logged, for the owner's quarterly share.
const TM_DIR = (Bun.env.STATS_DIR || "/data") + "/teams";
const TM_FILE = TM_DIR + "/teams.json", TU_FILE = TM_DIR + "/uses.json";
type Tm = { code: string; name: string; logo: string; c1: string; c2: string; owner: string; at: string };
type Tu = { code: string; d: string; at: string };
let teams: Record<string, Tm> = {}, tuses: Tu[] = [];
try { mkdirSync(TM_DIR, { recursive: true }); const f = Bun.file(TM_FILE); if (await f.exists()) { const j = await f.json(); if (j && typeof j === "object") teams = j; } const u = Bun.file(TU_FILE); if (await u.exists()) { const j = await u.json(); if (Array.isArray(j)) tuses = j; } } catch (e) { console.log("teams: starting empty", String(e)); }
const TM_CODE = /^[A-Z0-9]{2,12}-[0-9]{4}$/, TM_ID = /^[a-z0-9]{6,32}$/, TM_HEX = /^#[0-9a-fA-F]{6}$/;
let tmWin = 0, tmCount = 0;
function tmFlood() { const min = Math.floor(Date.now() / 60000); if (min !== tmWin) { tmWin = min; tmCount = 0; } return ++tmCount > 40; }
async function putTeam(req: Request): Promise<number> {
  if (Number(req.headers.get("content-length") || 0) > 700000) return 413;
  let t = ""; try { t = await req.text(); } catch (e) { return 400; }
  if (!t || t.length > 700000) return 413;
  let j: any; try { j = JSON.parse(t); } catch (e) { return 400; }
  const code = String(j && j.code || ""), owner = String(j && j.owner || ""), name = String(j && j.name || "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 22), logo = String(j && j.logo || "");
  if (!TM_CODE.test(code) || !TM_ID.test(owner) || !name || !TM_HEX.test(j.c1) || !TM_HEX.test(j.c2)) return 400;
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(logo) || logo.length > 600000) return 400;
  if (teams[code] && teams[code].owner !== owner) return 409;      // a code belongs to the phone that made it
  if (tmFlood() || (!teams[code] && Object.keys(teams).length >= 5000)) return 429;
  teams[code] = { code, name, logo, c1: j.c1, c2: j.c2, owner, at: teams[code] ? teams[code].at : new Date().toISOString() };
  try { await Bun.write(TM_FILE, JSON.stringify(teams)); } catch (e) { console.log("teams: could not save", String(e)); return 500; }
  return 200;
}
async function useTeam(code: string, d: string): Promise<boolean> {
  if (!teams[code] || !TM_ID.test(d) || tmFlood()) return false;
  tuses.push({ code, d, at: new Date().toISOString() });
  if (tuses.length > 200000) tuses = tuses.slice(-200000);
  try { await Bun.write(TU_FILE, JSON.stringify(tuses)); } catch (e) { console.log("teams: could not log use", String(e)); }
  return true;
}
function teamsPage() {
  const rows = Object.values(teams).sort((a, b) => a.at < b.at ? 1 : -1).map((t) => {
    const u = tuses.filter((x) => x.code === t.code), who = new Set(u.map((x) => x.d)).size, q = new Date(Date.now() - 92 * 864e5).toISOString(), uq = u.filter((x) => x.at >= q);
    return `<tr><td><img src="${t.logo}" alt=""></td><td><b>${esc(t.name)}</b><br><span>${esc(t.code)}</span></td><td>${esc(when(t.at))}</td><td>${u.length}</td><td>${who}</td><td>${uq.length} / ${new Set(uq.map((x) => x.d)).size}</td></tr>`; }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Fantasy League Jai Alai expansion teams</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}main{max-width:900px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 16px}
.t{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:560px}th,td{text-align:left;padding:8px;border-bottom:1px solid #262a33;vertical-align:middle}th{font-size:12px;color:#c9a55c;text-transform:uppercase;letter-spacing:.06em}td img{width:44px;height:44px;object-fit:contain}td span{color:#9a9da6;font-size:13px}
</style></head><body><main><h1>Expansion teams</h1><p>${Object.keys(teams).length} team${Object.keys(teams).length === 1 ? "" : "s"}. Plays counts every tournament started with the team's code; players counts different phones. Times are US Eastern.</p>
<div class="t"><table><tr><th>Logo</th><th>Team / code</th><th>Built</th><th>Plays (all time)</th><th>Players</th><th>Last 92 days: plays / players</th></tr>${rows || '<tr><td colspan="6">No expansion teams yet.</td></tr>'}</table></div></main></body></html>`;
}

// ---------------------------------------------------------------- ad-free subscriptions ($0.99 a month, through Stripe)
// The game sends a buyer to the Stripe payment link. Stripe sends them back with ?adfree_session={CHECKOUT_SESSION_ID};
// the game posts that id to /adfree/claim, this server asks Stripe whether that checkout really paid for a live subscription,
// and hands back an ad-free code (AF-XXXX-XXXX). The game keeps the code; any phone can use it at /adfree?code=...
// Each code is re-checked with Stripe at most every 6 hours, so a cancelled or unpaid subscription turns ads back on.
// Needs the variable STRIPE_SECRET_KEY (a restricted key that can read Checkout Sessions and Subscriptions is enough; skins use it too).
// Optional: ADFREE_PRICE, the Stripe price id of the $0.99 plan, so other purchases cannot be claimed as ad-free.
// The owner can see every code at /adfree-list?key=... (same key as /stats).
const AF_FILE = (Bun.env.STATS_DIR || "/data") + "/adfree.json";
const SK = Bun.env.STRIPE_SECRET_KEY || "", AF_PRICE = Bun.env.ADFREE_PRICE || "";
type AfCode = { sub: string; cust: string; email: string; status: string; until: number; checked: number; at: string; devices: string[] };
let af: { codes: Record<string, AfCode>; sessions: Record<string, string> } = { codes: {}, sessions: {} };
try { const f = Bun.file(AF_FILE); if (await f.exists()) { const j = await f.json(); if (j && j.codes && j.sessions) af = j; } } catch (e) { console.log("adfree: starting empty", String(e)); }
async function afSave() { try { await Bun.write(AF_FILE, JSON.stringify(af)); } catch (e) { console.log("adfree: could not save", String(e)); } }
const AF_CODE = /^AF-[A-Z2-9]{4}-[A-Z2-9]{4}$/, AF_SESS = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/, AF_DEV = /^[a-z0-9]{6,32}$/i;
const AF_LIVE = new Set(["active", "trialing", "past_due"]);   // past_due: Stripe is still retrying the card, so keep them ad-free meanwhile
let afWin = 0, afCount = 0;
function afFlood() { const m = Math.floor(Date.now() / 60000); if (m !== afWin) { afWin = m; afCount = 0; } return ++afCount > 120; }
async function stripeGet(path: string): Promise<any> {
  const r = await fetch((Bun.env.STRIPE_API_BASE || "https://api.stripe.com/v1/") + path, { headers: { authorization: "Bearer " + SK } });
  const j: any = await r.json().catch(() => null);
  if (!r.ok) throw new Error("stripe " + r.status + " " + (j && j.error ? j.error.message : ""));
  return j;
}
function afNewCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; for (;;) { const b = crypto.getRandomValues(new Uint8Array(8)); let c = "AF-"; for (let i = 0; i < 8; i++) { c += A[b[i] % A.length]; if (i === 3) c += "-"; } if (!af.codes[c]) return c; } }
function afDevice(c: AfCode, d: string) { if (!AF_DEV.test(d)) return; c.devices = (c.devices || []).filter((x) => x !== d); c.devices.push(d); if (c.devices.length > 5) c.devices = c.devices.slice(-5); }
function afSubFields(c: AfCode, sub: any) { c.status = String(sub.status || ""); c.until = Number(sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end) || 0) * 1000; c.checked = Date.now(); }
function afView(code: string, c: AfCode) { return { ok: true, code, active: AF_LIVE.has(c.status), until: c.until || null }; }
async function afClaim(session: string, d: string): Promise<[number, any]> {
  if (!SK) return [503, { ok: false, error: "not_open" }];
  if (!AF_SESS.test(session) || afFlood()) return [400, { ok: false }];
  const known = af.sessions[session];
  if (known && af.codes[known]) { afDevice(af.codes[known], d); await afSave(); return [200, afView(known, af.codes[known])]; }
  let cs: any; try { cs = await stripeGet("checkout/sessions/" + encodeURIComponent(session) + "?expand[]=subscription&expand[]=line_items"); } catch (e) { console.log("adfree: claim lookup failed", String(e)); return [400, { ok: false, error: "not_found" }]; }
  if (!cs || cs.mode !== "subscription" || cs.status !== "complete" || !cs.subscription) return [400, { ok: false, error: "not_paid" }];
  if (AF_PRICE) { const ids = ((cs.line_items && cs.line_items.data) || []).map((x: any) => x.price && x.price.id); if (ids.indexOf(AF_PRICE) < 0) return [400, { ok: false, error: "wrong_product" }]; }
  const sub = typeof cs.subscription === "object" ? cs.subscription : await stripeGet("subscriptions/" + encodeURIComponent(cs.subscription));
  const subId = String(sub.id);
  let code = Object.keys(af.codes).find((k) => af.codes[k].sub === subId);   // one code per subscription
  if (!code) { code = afNewCode(); af.codes[code] = { sub: subId, cust: String(cs.customer || ""), email: String((cs.customer_details && cs.customer_details.email) || ""), status: "", until: 0, checked: 0, at: new Date().toISOString(), devices: [] }; }
  af.sessions[session] = code; afSubFields(af.codes[code], sub); afDevice(af.codes[code], d);
  await afSave();
  return [200, afView(code, af.codes[code])];
}
async function afCheck(code: string, d: string): Promise<[number, any]> {
  code = code.toUpperCase().trim();
  if (!AF_CODE.test(code) || afFlood()) return [400, { ok: false }];
  const c = af.codes[code]; if (!c) return [404, { ok: false, error: "unknown_code" }];
  if (SK && Date.now() - (c.checked || 0) > 6 * 3600 * 1000) { try { afSubFields(c, await stripeGet("subscriptions/" + encodeURIComponent(c.sub))); } catch (e) { console.log("adfree: recheck failed", String(e)); } }
  afDevice(c, d); await afSave();
  return [200, afView(code, c)];
}
function afListPage() {
  const rows = Object.entries(af.codes).sort((a, b) => (a[1].at < b[1].at ? 1 : -1)).map(([k, c]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(c.email)}</td><td>${esc(c.status)}</td><td>${c.until ? esc(new Date(c.until).toISOString().slice(0, 10)) : ""}</td><td>${(c.devices || []).length}</td><td>${esc(when(c.at))}</td></tr>`).join("");
  const live = Object.values(af.codes).filter((c) => AF_LIVE.has(c.status)).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Ad-free subscribers</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}main{max-width:900px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 16px}
.t{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:560px}th,td{text-align:left;padding:8px;border-bottom:1px solid #262a33}th{font-size:12px;color:#c9a55c;text-transform:uppercase;letter-spacing:.06em}
</style></head><body><main><h1>Ad-free subscribers</h1><p>${live} active of ${Object.keys(af.codes).length} codes. ${SK ? "Checked with Stripe at most every 6 hours." : "STRIPE_SECRET_KEY is not set yet, so no new subscriptions can be claimed."}</p>
<div class="t"><table><tr><th>Code</th><th>Email</th><th>Stripe status</th><th>Paid through</th><th>Phones</th><th>Started (US Eastern)</th></tr>${rows || '<tr><td colspan="6">No subscribers yet.</td></tr>'}</table></div></main></body></html>`;
}

// ---------------------------------------------------------------- Limited Edition Skins ($7.99 one time, through Stripe)
// The skin payment link sends the buyer back with ?skin_session={CHECKOUT_SESSION_ID}. /skin/claim asks Stripe whether that checkout
// was paid for the skin product (SKIN_PRICE), reads which skin it was from client_reference_id (set by the game), and hands back a
// skin code (SK-XXXX-XXXX) that unlocks the skin on any phone at /skin?code=... The owner sees every sale at /skins-list?key=...
const SK_FILE = (Bun.env.STATS_DIR || "/data") + "/skins.json";
const SK_PRICE = Bun.env.SKIN_PRICE || "";
const skProd: string[] = [];                                       // the skin product, looked up once from SKIN_PRICE
type SkCode = { amt?: number; skin: string; ref: string; email: string; name: string; at: string; session: string; devices: string[] };
let sk: { codes: Record<string, SkCode>; sessions: Record<string, string> } = { codes: {}, sessions: {} };
try { const f = Bun.file(SK_FILE); if (await f.exists()) { const j = await f.json(); if (j && j.codes && j.sessions) sk = j; } } catch (e) { console.log("skins: starting empty", String(e)); }
async function skSave() { try { await Bun.write(SK_FILE, JSON.stringify(sk)); } catch (e) { console.log("skins: could not save", String(e)); } }
const SK_CODE = /^SK-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
function skNewCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; for (;;) { const b = crypto.getRandomValues(new Uint8Array(8)); let c = "SK-"; for (let i = 0; i < 8; i++) { c += A[b[i] % A.length]; if (i === 3) c += "-"; } if (!sk.codes[c]) return c; } }
function skView(code: string, c: SkCode) { return { ok: true, code, skin: c.skin, avatar: c.skin === "Your_Avatar", ref: c.ref }; }
async function skClaim(session: string, d: string): Promise<[number, any]> {
  if (!SK) return [503, { ok: false, error: "not_open" }];
  if (!AF_SESS.test(session) || afFlood()) return [400, { ok: false }];
  const known = sk.sessions[session];
  if (known && sk.codes[known]) { afDevice(sk.codes[known] as any, d); await skSave(); return [200, skView(known, sk.codes[known])]; }
  let cs: any; try { cs = await stripeGet("checkout/sessions/" + encodeURIComponent(session) + "?expand[]=line_items"); } catch (e) { console.log("skins: claim lookup failed", String(e)); return [400, { ok: false, error: "not_found" }]; }
  if (!cs || cs.mode !== "payment" || cs.status !== "complete" || cs.payment_status !== "paid") return [400, { ok: false, error: "not_paid" }];
  if (SK_PRICE) {                                                  // any price of the skin product counts, so a new price ($4.99) works with no change here
    const okIds = SK_PRICE.split(",").map(x => x.trim()).filter(Boolean), items = (cs.line_items && cs.line_items.data) || [];
    if (!skProd.length) { for (const id of okIds) { try { const pr = await stripeGet("prices/" + encodeURIComponent(id)); if (pr && pr.product) skProd.push(String(pr.product)); } catch (e) { console.log("skins: price lookup failed", String(e)); } } }
    const good = items.some((x: any) => x.price && (okIds.indexOf(x.price.id) >= 0 || skProd.indexOf(String(x.price.product)) >= 0));
    if (!good) return [400, { ok: false, error: "wrong_product" }];
  }
  const ref = String(cs.client_reference_id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 120);
  const m = /^(Your_Avatar)(?:_([A-Za-z0-9_-]{1,100}))?$/.exec(ref);
  const skin = m ? "Your_Avatar" : (ref || "Unknown");
  const code = skNewCode();
  sk.codes[code] = { amt: Number(cs.amount_total || 0), skin, ref: m && m[2] ? m[2] : "", email: String((cs.customer_details && cs.customer_details.email) || ""), name: String((cs.customer_details && cs.customer_details.name) || ""), at: new Date().toISOString(), session, devices: [] };
  sk.sessions[session] = code; afDevice(sk.codes[code] as any, d);
  await skSave();
  return [200, skView(code, sk.codes[code])];
}
async function skCheck(code: string, d: string): Promise<[number, any]> {
  code = code.toUpperCase().trim();
  if (!SK_CODE.test(code) || afFlood()) return [400, { ok: false }];
  const c = sk.codes[code]; if (!c) return [404, { ok: false, error: "unknown_code" }];
  afDevice(c as any, d); await skSave();
  return [200, skView(code, c)];
}
function skListPage() {
  const rows = Object.entries(sk.codes).sort((a, b) => (a[1].at < b[1].at ? 1 : -1)).map(([k, c]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(c.skin.replace(/_/g, " "))}${c.ref ? " (request " + esc(c.ref) + ")" : ""}</td><td>${esc(c.name)}</td><td>${esc(c.email)}</td><td>${(c.devices || []).length}</td><td>${esc(when(c.at))}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Skin sales</title><style>
body{margin:0;background:#0b0c0f;color:#f1efe8;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}main{max-width:960px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9a9da6;margin:0 0 16px}
.t{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:620px}th,td{text-align:left;padding:8px;border-bottom:1px solid #262a33}th{font-size:12px;color:#c9a55c;text-transform:uppercase;letter-spacing:.06em}
</style></head><body><main><h1>Skin sales</h1><p>${Object.keys(sk.codes).length} skins sold. Your Avatar sales show the photo request number; build those from the avatar requests page.</p>
<div class="t"><table><tr><th>Code</th><th>Skin</th><th>Name</th><th>Email</th><th>Phones</th><th>Bought (US Eastern)</th></tr>${rows || '<tr><td colspan="6">No skins sold yet.</td></tr>'}</table></div></main></body></html>`;
}

// ---------------------------------------------------------------- report dump (owner-only, in Railway logs)
// When REPORT_DUMP is "1", the totals and feedback rows are written to this service's logs at startup so the owner can build a report.
if (Bun.env.REPORT_DUMP === "1") {
  console.log("STATSDUMP " + JSON.stringify({ players: Object.keys(stats.users).length, days: stats.days }));
  for (const r of feedback) console.log("FBROW " + JSON.stringify(r));
  for (const t of Object.values(teams)) { const u = tuses.filter((x) => x.code === t.code); console.log("TEAMROW " + JSON.stringify({ code: t.code, name: t.name, at: t.at, plays: u.length, players: new Set(u.map((x) => x.d)).size })); }
  console.log("DUMPEND " + feedback.length);
}

Bun.serve<Data>({
  port: Number(Bun.env.PORT) || 3000,
  hostname: "0.0.0.0",
  maxRequestBodySize: 3 * 1024 * 1024,
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const data: Data = { id: "p" + nextId++ + Math.random().toString(36).slice(2, 6), code: null, win: 0, count: 0 };
      if (server.upgrade(req, { data })) return undefined as any;
      return new Response("Expected a WebSocket connection", { status: 426, headers: cors });
    }
    if (url.pathname === "/health") return new Response("ok", { headers: cors });
    if ((url.pathname === "/adfree" || url.pathname === "/adfree/claim") && req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/adfree/claim" && req.method === "POST") return afClaim(String(url.searchParams.get("session") || ""), String(url.searchParams.get("d") || "")).then(([st, j]) => new Response(JSON.stringify(j), { status: st, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if (url.pathname === "/adfree") return afCheck(String(url.searchParams.get("code") || ""), String(url.searchParams.get("d") || "")).then(([st, j]) => new Response(JSON.stringify(j), { status: st, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if ((url.pathname === "/skin" || url.pathname === "/skin/claim") && req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/skin/claim" && req.method === "POST") return skClaim(String(url.searchParams.get("session") || ""), String(url.searchParams.get("d") || "")).then(([st, j]) => new Response(JSON.stringify(j), { status: st, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if (url.pathname === "/skin") return skCheck(String(url.searchParams.get("code") || ""), String(url.searchParams.get("d") || "")).then(([st, j]) => new Response(JSON.stringify(j), { status: st, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if (url.pathname === "/skins-list") { if (!KEY || url.searchParams.get("key") !== KEY) return new Response("Not found", { status: 404 }); return new Response(skListPage(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }); }
    if (url.pathname === "/adfree-list") { if (!KEY || url.searchParams.get("key") !== KEY) return new Response("Not found", { status: 404 }); return new Response(afListPage(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }); }
    if (url.pathname === "/feedback" && req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/feedback" && req.method === "POST") return addFeedback(req).then((ok) => new Response(JSON.stringify({ ok }), { status: ok ? 200 : 400, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if (url.pathname === "/feedback" || url.pathname === "/feedback.csv") {
      const k = url.searchParams.get("key") || "";
      if (!KEY || k !== KEY) return new Response("Not found", { status: 404 });
      if (url.pathname === "/feedback.csv") return new Response(feedbackCsv(), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="flja-feedback.csv"', "cache-control": "no-store" } });
      return new Response(feedbackPage(k), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    if ((url.pathname === "/team" || url.pathname === "/team-use") && req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/team" && req.method === "POST") return putTeam(req).then((st) => new Response(JSON.stringify({ ok: st === 200 }), { status: st, headers: { ...cors, "content-type": "application/json" } }));
    if (url.pathname === "/team") { const c = String(url.searchParams.get("code") || "").toUpperCase().trim(), t = TM_CODE.test(c) ? teams[c] : undefined;
      return new Response(JSON.stringify(t ? { ok: true, team: { code: t.code, name: t.name, logo: t.logo, c1: t.c1, c2: t.c2 } } : { ok: false }), { status: t ? 200 : 404, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }); }
    if (url.pathname === "/team-use" && req.method === "POST") { const c = String(url.searchParams.get("code") || "").toUpperCase(), d = String(url.searchParams.get("d") || "");
      return useTeam(c, d).then((ok) => new Response(null, { status: ok ? 204 : 400, headers: cors })); }
    if (url.pathname === "/teams") { const k = url.searchParams.get("key") || ""; if (!KEY || k !== KEY) return new Response("Not found", { status: 404 }); return new Response(teamsPage(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }); }
    if (url.pathname === "/avatar" && req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type" } });
    if (url.pathname === "/avatar" && req.method === "POST") return addAvatar(req).then((id) => new Response(JSON.stringify({ ok: !!id, id }), { status: id ? 200 : 400, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } }));
    if (url.pathname === "/avatars" || url.pathname === "/avatar-photo" || url.pathname === "/avatar-delete") {
      const k = url.searchParams.get("key") || "", id = url.searchParams.get("id") || "", v = url.searchParams.get("v") === "side" ? "side" : "front";
      if (!KEY || k !== KEY) return new Response("Not found", { status: 404 });
      if (url.pathname === "/avatar-delete") {
        if (req.method !== "POST") return new Response("Not found", { status: 404 });
        return delAvatar(id).then(() => new Response(null, { status: 303, headers: { location: "/avatars?key=" + encodeURIComponent(k) } }));
      }
      if (url.pathname === "/avatar-photo") {
        const a = AV_ID.test(id) ? avatars.find((x) => x.id === id) : undefined;
        if (!a) return new Response("Not found", { status: 404 });
        const h: Record<string, string> = { "content-type": "image/jpeg", "cache-control": "private, no-store" };
        if (url.searchParams.get("dl")) h["content-disposition"] = 'attachment; filename="avatar-' + a.name.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 30) + "-" + v + '.jpg"';
        return new Response(Bun.file(AV_DIR + "/" + id + "-" + v + ".jpg"), { headers: h });
      }
      return new Response(avatarsPage(k), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    if (url.pathname === "/t") { record(url.searchParams); return new Response(null, { status: 204, headers: { ...cors, "cache-control": "no-store" } }); }
    if (url.pathname === "/stats.csv" || url.pathname === "/stats.json") {
      if (!KEY || url.searchParams.get("key") !== KEY) return new Response("Not found", { status: 404 });
      if (url.pathname === "/stats.csv") return new Response(statsCsv(), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="fantasy-league-jai-alai-stats.csv"', "cache-control": "no-store" } });
      const S: any = statsSummary(); delete S.totals; S.cohorts = Object.fromEntries(S.cohorts); S.days = stats.days; S.regions = stats.tz; S.sponsors = stats.ads; S.generated = new Date().toISOString();
      return new Response(JSON.stringify(S, null, 2), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (url.pathname === "/stats") {
      if (!KEY || url.searchParams.get("key") !== KEY) return new Response("Not found", { status: 404 });
      return new Response(statsPage(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    return new Response("Fantasy League Jai Alai relay is running. Players connected: " + clients.size, { headers: { "content-type": "text/plain", ...cors } });
  },
  websocket: {
    maxPayloadLength: 16 * 1024,
    idleTimeout: 120,
    open(ws) { clients.add(ws); },
    message(ws, raw) {
      const d = ws.data as Data, sec = Math.floor(Date.now() / 1000);
      if (sec !== d.win) { d.win = sec; d.count = 0; }
      if (++d.count > 60) return;                              // at most about 60 messages a second per player
      let m: any;
      try { m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw as any)); } catch (e) { return; }
      if (!m || typeof m !== "object") return;
      if (m.fl === null || m.fl === undefined) {               // the player left their game
        if (d.code) roomSend(ws, { bye: 1, id: d.id });
        d.code = null;
        return;
      }
      if (typeof m.fl !== "object" || typeof m.fl.code !== "string") return;
      const code = m.fl.code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      if (code.length !== 4) return;
      if (d.code && d.code !== code) roomSend(ws, { bye: 1, id: d.id });
      d.code = code;
      roomSend(ws, { id: d.id, fl: m.fl });
    },
    close(ws) {
      clients.delete(ws);
      const d = ws.data as Data;
      if (d.code) roomSend(ws, { bye: 1, id: d.id });
    },
  },
});

console.log("Fantasy League Jai Alai relay listening on " + (Bun.env.PORT || 3000));

