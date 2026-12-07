// RP Wire fast lane (supervisor ruling 30 Nov; team vote 30 Nov for split caps, accounts catch-up and the red-workflow alert).
// Two X API v2 recent searches from the same Worker, output to KV only (nothing feeds the app or the desk yet):
//   accounts query (the five from: accounts plus issuers Grayscale, Bitwise, 21shares_us, vaneck_us and Fidelity Digital Assets / DigitalAssets) every 5 minutes, keyword query every 15 minutes.
// Each query passes since_id (the newest post id seen by that query, kept in KV). First run with no since_id: no backfill,
// start_time = now - the query's interval, max_results = 10.
// Accounts lane never skips: when a page comes back with next_token it follows it in the same run until it reaches since_id.
// Keyword lane reads one page of 10 per run and may skip older posts.
// Hard caps per UTC day, split by lane so a busy keyword lane can never use the accounts lane's share:
//   billed posts (sum of meta.result_count; X bills per post returned): accounts 100 + keywords 200 = 300
//   requests: accounts 288 (one a run) + 10 catch-up pages (100 posts / 10 a page) = 298, keywords 96, total 394
// A cap is checked before every request, so it is never passed. When a lane hits its cap (or would run out mid-catch-up) it stops
// for the rest of the UTC day, writes wire_halt:<lane> in KV, and raises the red alert: it dispatches .github/workflows/wire-halt.yml
// (fails red so the supervisor's red-run watch tells the room) at most once per UTC day (KV key wire:alert:<day>), and pings
// HEARTBEAT_URL/fail when configured. The hourly tick keeps reporting a halt as a problem until 00:00 UTC.
// 429 / 5xx / network errors: no retry inside a run; the query backs off (429 honours x-rate-limit-reset) and is skipped until then.
// Secrets: X_BEARER_TOKEN only from env and only sent to api.x.com; GH_TOKEN only to api.github.com; never logged, never stored.
// Without X_BEARER_TOKEN the cron is a quiet no-op.

export const X_SEARCH = "https://api.x.com/2/tweets/search/recent";
export const QUERY_MAX = 512; // X API recent search query limit, self-serve access (docs.x.com/x-api/posts/search/integrate/build-a-query)
export const ACCOUNTS = ["swiftcommunity", "chainlink", "Strategy", "saylor", "The_DTCC",
  "Grayscale", "Bitwise", "21shares_us", "vaneck_us", "DigitalAssets"];
export const KEYWORDS = ["Saylor", "MicroStrategy", "$MSTR", "Fed", "FOMC", "Powell", "Chainlink", "$LINK", "CCIP",
  "BlackRock", "iShares", "Grayscale", "Bitwise", "Fidelity", "VanEck", "21Shares", "Franklin", "Invesco", "ARK", "ARKB"];
export const CONTEXT = ["bitcoin", "BTC", "ETF", "crypto"];
const fromAll = ACCOUNTS.map((a) => `from:${a}`);
const PAGE = 10;
export const QUERIES = {
  accounts: { cron: "*/5 * * * *", interval_min: 5, max_results: PAGE, paginate: true, daily_posts: 100,
    runs_per_day: 288, daily_requests: 288 + 100 / PAGE,
    q: `(${fromAll.join(" OR ")}) -is:retweet` },
  // keyword posts must also mention bitcoin/BTC/ETF/crypto and come from verified authors; the five accounts are excluded (read above)
  keywords: { cron: "1,16,31,46 * * * *", interval_min: 15, max_results: PAGE, paginate: false, daily_posts: 200,
    runs_per_day: 96, daily_requests: 96,
    q: `(${KEYWORDS.join(" OR ")}) (${CONTEXT.join(" OR ")}) is:verified -is:retweet -is:nullcast ${ACCOUNTS.map((a) => `-from:${a}`).join(" ")}` },
};
export const DAILY_POST_CAP = QUERIES.accounts.daily_posts + QUERIES.keywords.daily_posts;          // 300
export const DAILY_REQUEST_CAP = QUERIES.accounts.daily_requests + QUERIES.keywords.daily_requests; // 394
export const MAX_PAGES_PER_RUN = 10;   // accounts catch-up never needs more inside its 100-post share
export const BACKOFF_MAX_MIN = 60;
export const POST_TTL_S = 7 * 86400;
export const SEEN_KEEP = 500;
export const STATE_KEY = "wire:state";
export const haltKey = (k) => `wire_halt:${k}`;
export const alertKey = (day) => `wire:alert:${day}`;
export const ALERT_WORKFLOW = "wire-halt.yml";

// First week of daily reserve-usage logging (supervisor, 7 Dec): starts on the UTC day of the first live wire tick
// (token configured). For 7 UTC days the hourly tick logs billed posts used per lane against the 100 / 200 caps.
// Nothing is written under data/; the line goes to the Worker run log (the hourly invocation summary).
// If usage nears the cap, the issuers move back to the keywords lane first (manual; this only reports the numbers).
export const USAGE_LOG_DAYS = 7;
export function addUtcDays(day, n) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}
export function reserveUsageLine(s) {
  const a = (s && s.posts && s.posts.accounts) || 0, k = (s && s.posts && s.posts.keywords) || 0;
  return `RP Wire reserve ${s.day} UTC: accounts ${a}/100 billed posts, keywords ${k}/200. If usage nears the cap, the issuers move back to the keywords lane first.`;
}
export function shouldLogReserveUsage(s, day) {
  const start = s && s.usage_log_start;
  if (!start || !day) return false;
  return day >= start && day < addUtcDays(start, USAGE_LOG_DAYS);
}
// read-only: the hourly tick must not write KV. Returns the log line during the first week, else null.
export async function reserveUsageForLog(env, now) {
  if (!env || !env.WIRE) return null;
  let s;
  try { s = rollDay(await env.WIRE.get(STATE_KEY, "json"), now); } catch (e) { return null; }
  if (!shouldLogReserveUsage(s, utcDay(now))) return null;
  return reserveUsageLine(s);
}

export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
export const cronToQuery = (cron) => Object.keys(QUERIES).find((k) => QUERIES[k].cron === cron) || null;
const zero = () => ({ accounts: 0, keywords: 0 });

export function freshState(day) { return { day, posts: zero(), requests: zero(), q: {}, seen: [] }; }
// roll counters at the UTC day boundary; since_id, back-off, seen ids and usage_log_start carry over
export function rollDay(s, now) {
  const day = utcDay(now);
  if (!s || typeof s !== "object") return freshState(day);
  const keep = { q: s.q || {}, seen: s.seen || [], usage_log_start: s.usage_log_start };
  if (s.day !== day || typeof s.posts !== "object" || typeof s.requests !== "object") return { ...freshState(day), ...keep };
  return { day, posts: { ...zero(), ...s.posts }, requests: { ...zero(), ...s.requests }, ...keep };
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
// which cap (if any) stops the next request (up to max_results posts) for lane k. Checked BEFORE every request.
export function capHit(s, k) {
  const Q = QUERIES[k], p = s.posts[k] || 0, r = s.requests[k] || 0;
  if (p + Q.max_results > Q.daily_posts) return `${k} billed-post share ${p >= Q.daily_posts ? "reached" : "would be passed"} (${p}${p >= Q.daily_posts ? "" : ` + up to ${Q.max_results}`} of ${Q.daily_posts})`;
  if (r >= Q.daily_requests) return `${k} request share reached (${r}/${Q.daily_requests})`;
  if (sum(s.posts) + Q.max_results > DAILY_POST_CAP) return `daily billed-post cap would be passed (${sum(s.posts)} of ${DAILY_POST_CAP})`;
  if (sum(s.requests) >= DAILY_REQUEST_CAP) return `daily request cap reached (${sum(s.requests)}/${DAILY_REQUEST_CAP})`;
  return null;
}
export function backoffMin(k, n, status, resetEpochS, now) {
  if (status === 429 && Number.isFinite(resetEpochS) && resetEpochS * 1000 > now) return Math.min(BACKOFF_MAX_MIN, Math.ceil((resetEpochS * 1000 - now) / 60000));
  return Math.min(BACKOFF_MAX_MIN, QUERIES[k].interval_min * 2 ** Math.max(0, n - 1));
}
// numeric compare of X post ids (snowflakes are longer than 2^53)
export const idGt = (a, b) => (a.length !== b.length ? a.length > b.length : a > b);

export function buildUrl(k, st, now, nextToken) {
  const Q = QUERIES[k], p = new URLSearchParams({ query: Q.q, max_results: String(Q.max_results), "tweet.fields": "created_at,author_id,lang,public_metrics,conversation_id" });
  if (st && st.since_id) p.set("since_id", st.since_id);
  else p.set("start_time", new Date(now - Q.interval_min * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  if (nextToken) p.set("next_token", nextToken);
  return `${X_SEARCH}?${p}`;
}

// red alert: wire-halt.yml dispatched at most once per UTC day (KV key written BEFORE the dispatch, so a retry can never double it),
// plus HEARTBEAT_URL/fail when configured. Returns a short status for the log line (never a secret).
export async function raiseAlert(env, fetchFn, now, reason) {
  const out = {};
  const day = utcDay(now), kv = env.WIRE;
  const hb = env.HEARTBEAT_URL;
  if (hb) {
    try { const r = await fetchFn(`${hb.replace(/\/+$/, "")}/fail`, { method: "POST", body: `RP Wire: ${reason}`.slice(0, 9000) }); out.heartbeat = `fail ${r.status}`; }
    catch (e) { out.heartbeat = "unreachable"; }
  }
  let sent = null;
  try { sent = kv ? await kv.get(alertKey(day)) : null; } catch (e) { sent = null; }
  if (sent) { out.workflow = "already alerted today"; return out; }
  if (!env.GH_TOKEN) { out.workflow = "GH_TOKEN not set: cannot dispatch wire-halt.yml"; return out; }
  try { await kv.put(alertKey(day), JSON.stringify({ at: new Date(now).toISOString(), reason }), { expirationTtl: 3 * 86400 }); } catch (e) { out.workflow = "KV write failed: not dispatched"; return out; }
  const repo = env.REPO || "AtenRa-Tech/rp-terminal", ref = env.REF || "main";
  try {
    const r = await fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/${ALERT_WORKFLOW}/dispatches`, { method: "POST",
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "rpt-wire", "content-type": "application/json" },
      body: JSON.stringify({ ref, inputs: { reason: `RP Wire fast lane: ${reason}`.slice(0, 900) } }) });
    out.workflow = r.status === 204 || r.ok ? "dispatched" : `dispatch failed (HTTP ${r.status})`;
  } catch (e) { out.workflow = "dispatch error"; }
  return out;
}

// today's halts (also read by the hourly tick so the alert repeats while a lane is stopped)
export async function activeHalts(env, now) {
  if (!env.WIRE) return [];
  const day = utcDay(now), out = [];
  for (const k of Object.keys(QUERIES)) {
    try { const h = await env.WIRE.get(haltKey(k), "json"); if (h && h.day === day) out.push(h); } catch (e) { /* unreadable: no halt */ }
  }
  return out;
}

async function halt(env, fetchFn, kv, s, k, now, reason, extra = {}) {
  const rec = { day: s.day, at: new Date(now).toISOString(), query: k, reason, posts: s.posts, requests: s.requests, ...extra };
  await kv.put(haltKey(k), JSON.stringify(rec), { expirationTtl: 3 * 86400 });
  return raiseAlert(env, fetchFn, now, `${k} lane HALTED for the rest of ${s.day} UTC: ${reason}${extra.gap ? ` (posts between ${extra.gap.after} and ${extra.gap.before} not read)` : ""}`);
}

export async function wireTick(env, k, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const now = deps.now != null ? deps.now : Date.now();
  const log = deps.log || ((...a) => console.log(...a));
  const out = { wire: k, at: new Date(now).toISOString() };
  const done = (o) => { log(JSON.stringify(o)); return o; };
  if (!QUERIES[k]) return done({ ...out, skip: "unknown query" });
  if (!env.X_BEARER_TOKEN) return done({ ...out, skip: "X_BEARER_TOKEN not configured: fast lane idle" });
  if (!env.WIRE) return done({ ...out, skip: "KV binding WIRE missing: fast lane idle" });
  const kv = env.WIRE, Q = QUERIES[k];
  let s;
  try { s = rollDay(await kv.get(STATE_KEY, "json"), now); } catch (e) { return done({ ...out, skip: "KV read failed" }); }
  if (!s.usage_log_start) s.usage_log_start = s.day; // first live tick starts the 7-day reserve-usage log window
  let h = null;
  try { h = await kv.get(haltKey(k), "json"); } catch (e) { h = null; }
  if (h && h.day === s.day) return done({ ...out, skip: `halted today: ${h.reason}` });

  const st = { ...(s.q[k] || {}) };
  if (st.backoff_until && now < st.backoff_until) return done({ ...out, skip: `backing off until ${new Date(st.backoff_until).toISOString()} (${st.fails} failure(s), last HTTP ${st.last_status})` });

  const seen = new Set(s.seen);
  let billed = 0, stored = 0, dup = 0, pages = 0, newest = null, oldest = null, next = null, failed = null;
  const save = async () => {
    if (s.seen.length > SEEN_KEEP) s.seen = s.seen.slice(-SEEN_KEEP);
    s.q[k] = st; await kv.put(STATE_KEY, JSON.stringify(s));
  };
  // one page per loop; the accounts lane follows next_token until it reaches since_id (X stops returning next_token there)
  do {
    const cap = capHit(s, k);
    if (cap) {
      if (pages === 0) { out.halted = cap; out.alert = await halt(env, fetchFn, kv, s, k, now, cap); }
      else {
        // ran out mid-catch-up: never a silent skip. Keep what was read, advance since_id, name the gap in the halt and the alert.
        const gap = { after: st.since_id || `start_time ${new Date(now - Q.interval_min * 60000).toISOString()}`, before: oldest };
        out.halted = `${cap} during catch-up`; out.gap = gap;
        out.alert = await halt(env, fetchFn, kv, s, k, now, out.halted, { gap });
      }
      break;
    }
    s.requests[k] += 1; pages += 1;
    let r = null, err = null;
    try { r = await fetchFn(buildUrl(k, st, now, next), { headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}`, "User-Agent": "rpt-wire" } }); }
    catch (e) { err = String((e && e.message) || e).slice(0, 120); }
    const status = r ? r.status : 0;
    if (!(r && r.ok)) {
      const reset = r && r.headers && typeof r.headers.get === "function" ? Number(r.headers.get("x-rate-limit-reset")) : NaN;
      failed = { status: status || "network", err, reset }; break;
    }
    let j = {};
    try { j = await r.json(); } catch (e) { j = {}; }
    const data = Array.isArray(j.data) ? j.data : [], meta = j.meta || {};
    const n = Number.isFinite(meta.result_count) ? meta.result_count : data.length;
    s.posts[k] += n; billed += n;
    for (const p of data) {
      if (!p || !p.id) continue;
      if (!newest || idGt(p.id, newest)) newest = p.id;
      if (!oldest || idGt(oldest, p.id)) oldest = p.id;
      if (seen.has(p.id)) { dup++; continue; }
      seen.add(p.id); s.seen.push(p.id); stored++;
      await kv.put(`wire:post:${p.id}`, JSON.stringify({ id: p.id, q: k, text: p.text, author_id: p.author_id, created_at: p.created_at, lang: p.lang,
        conversation_id: p.conversation_id, metrics: p.public_metrics, fetched_at: out.at }), { expirationTtl: POST_TTL_S });
    }
    if (meta.newest_id && (!newest || idGt(meta.newest_id, newest))) newest = meta.newest_id;
    next = Q.paginate && meta.next_token && pages < MAX_PAGES_PER_RUN ? meta.next_token : null;
    if (!Q.paginate && meta.next_token) out.more = true; // keyword lane: older posts beyond this page are skipped by design
    if (Q.paginate && meta.next_token && pages >= MAX_PAGES_PER_RUN) out.page_limit = true;
  } while (next);

  if (failed) {
    const fails = (st.fails || 0) + 1, status = failed.status;
    let mins;
    if (status === 429 || status === "network" || status >= 500) mins = backoffMin(k, fails, status === "network" ? 0 : status, failed.reset, now);
    else mins = BACKOFF_MAX_MIN; // 400/401/403: bad query, stale since_id or token problem; wait the longest
    Object.assign(st, { fails, last_status: status, backoff_until: now + mins * 60000 });
    if (status === 400) delete st.since_id;
    Object.assign(out, { status, error: failed.err || undefined, backoff_min: mins });
    if (status === 401 || status === 403) out.alert = await raiseAlert(env, fetchFn, now, `X API refused the ${k} query (HTTP ${status}); token missing scope, expired or out of credits?`);
  }
  // since_id only moves forward. A failed request (even mid-catch-up) leaves it where it was, so the next run after the back-off
  // reads the whole gap again (stored posts are deduped); a halt mid-catch-up advances it and names the gap in the alert.
  if (!failed && newest && (!st.since_id || idGt(newest, st.since_id))) st.since_id = newest;
  if (!failed) Object.assign(st, { fails: 0, last_status: 200, last_ok: out.at, backoff_until: undefined });
  if (pages) Object.assign(out, { pages, billed, stored, duplicates: dup, since_id: st.since_id || null });
  out.posts_today = s.posts[k]; out.requests_today = s.requests[k];
  await save();
  return done(out);
}
