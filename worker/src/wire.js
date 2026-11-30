// RP Wire fast lane (supervisor ruling 30 Nov). Two X API v2 recent searches from the same Worker, output to KV only
// (nothing feeds the app or the desk yet):
//   accounts query (the five from: accounts) every 5 minutes, keyword query every 15 minutes.
// Each query passes since_id (the newest post id seen by that query, kept in KV). First run with no since_id: no backfill,
// start_time = now - the query's interval and max_results = 10.
// Hard caps per UTC day: 300 billed posts (sum of meta.result_count, X bills per post returned) and 384 requests
// (288 accounts + 96 keywords). The lane stops at whichever it hits first, writes a wire_halt record in KV,
// pings HEARTBEAT_URL/fail when configured, and the hourly tick keeps reporting the halt until the UTC day ends.
// 429 / 5xx / network errors: no retry inside a tick; the query backs off (429 honours x-rate-limit-reset) and is skipped until then.
// Secrets: X_BEARER_TOKEN only from env, only sent to api.x.com, never logged, never stored. Without it the cron is a quiet no-op.

export const X_SEARCH = "https://api.x.com/2/tweets/search/recent";
export const QUERY_MAX = 512; // X API recent search query limit, self-serve access (docs.x.com/x-api/posts/search/integrate/build-a-query)
export const ACCOUNTS = ["swiftcommunity", "chainlink", "Strategy", "saylor", "The_DTCC"];
export const KEYWORDS = ["Saylor", "MicroStrategy", "$MSTR", "Fed", "FOMC", "Powell", "Chainlink", "$LINK", "CCIP",
  "BlackRock", "iShares", "Grayscale", "Bitwise", "Fidelity", "VanEck", "21Shares", "Franklin", "Invesco", "ARK", "ARKB"];
export const CONTEXT = ["bitcoin", "BTC", "ETF", "crypto"];
const fromAll = ACCOUNTS.map((a) => `from:${a}`);
// Keyword posts must also mention bitcoin/BTC/ETF/crypto and come from verified authors; the five accounts are excluded
// there because the accounts query already reads them (no double billing).
export const QUERIES = {
  accounts: { cron: "*/5 * * * *", interval_min: 5, daily_requests: 288, max_results: 10,
    q: `(${fromAll.join(" OR ")}) -is:retweet` },
  keywords: { cron: "1,16,31,46 * * * *", interval_min: 15, daily_requests: 96, max_results: 10,
    q: `(${KEYWORDS.join(" OR ")}) (${CONTEXT.join(" OR ")}) is:verified -is:retweet -is:nullcast ${ACCOUNTS.map((a) => `-from:${a}`).join(" ")}` },
};
export const DAILY_POST_CAP = 300;     // billed posts per UTC day (sum of result_count over both queries)
export const DAILY_REQUEST_CAP = 384;  // 288 + 96 requests per UTC day
export const BACKOFF_MAX_MIN = 60;     // longest back-off after repeated 429/5xx
export const POST_TTL_S = 7 * 86400;   // stored posts expire after 7 days
export const SEEN_KEEP = 500;          // post ids remembered in state for dedupe without a KV read per post
export const STATE_KEY = "wire:state", HALT_KEY = "wire_halt";

export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
export const cronToQuery = (cron) => Object.keys(QUERIES).find((k) => QUERIES[k].cron === cron) || null;

export function freshState(day) {
  return { day, posts: 0, requests: 0, per: { accounts: 0, keywords: 0 }, q: {}, seen: [] };
}
// roll counters at the UTC day boundary; since_id, back-off and seen ids carry over
export function rollDay(s, now) {
  const day = utcDay(now);
  if (!s || typeof s !== "object") return freshState(day);
  if (s.day !== day) return { ...freshState(day), q: s.q || {}, seen: s.seen || [] };
  return { ...freshState(day), ...s, per: { accounts: 0, keywords: 0, ...(s.per || {}) }, q: s.q || {}, seen: s.seen || [] };
}
// which cap (if any) stops a request of up to max_results posts for query k. Checked BEFORE the request so a cap is never exceeded.
export function capHit(s, k) {
  const Q = QUERIES[k];
  if (s.posts >= DAILY_POST_CAP) return `daily billed-post cap reached (${s.posts}/${DAILY_POST_CAP})`;
  if (s.posts + Q.max_results > DAILY_POST_CAP) return `daily billed-post cap would be passed (${s.posts} + up to ${Q.max_results} > ${DAILY_POST_CAP})`;
  if (s.requests >= DAILY_REQUEST_CAP) return `daily request cap reached (${s.requests}/${DAILY_REQUEST_CAP})`;
  if ((s.per[k] || 0) >= Q.daily_requests) return `daily ${k} request cap reached (${s.per[k]}/${Q.daily_requests})`;
  return null;
}
// back-off in minutes after the n-th consecutive failure: 429 uses x-rate-limit-reset when given, else doubles from the interval, capped at 60
export function backoffMin(k, n, status, resetEpochS, now) {
  if (status === 429 && Number.isFinite(resetEpochS) && resetEpochS * 1000 > now) return Math.min(BACKOFF_MAX_MIN, Math.ceil((resetEpochS * 1000 - now) / 60000));
  return Math.min(BACKOFF_MAX_MIN, QUERIES[k].interval_min * 2 ** Math.max(0, n - 1));
}
// numeric compare of X post ids (snowflakes are longer than 2^53)
export const idGt = (a, b) => (a.length !== b.length ? a.length > b.length : a > b);

export function buildUrl(k, st, now) {
  const Q = QUERIES[k], p = new URLSearchParams({ query: Q.q, max_results: String(Q.max_results), "tweet.fields": "created_at,author_id,lang,public_metrics,conversation_id" });
  if (st && st.since_id) p.set("since_id", st.since_id);
  else p.set("start_time", new Date(now - Q.interval_min * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  return `${X_SEARCH}?${p}`;
}

async function alert(env, fetchFn, msg) {
  const hb = env.HEARTBEAT_URL;
  if (!hb) return "not configured";
  try { const r = await fetchFn(`${hb.replace(/\/+$/, "")}/fail`, { method: "POST", body: msg.slice(0, 9000) }); return `fail ${r.status}`; }
  catch (e) { return "unreachable"; }
}

// the halt for today, if any (also read by the hourly tick so the alert repeats while the lane is stopped)
export async function activeHalt(env, now) {
  if (!env.WIRE) return null;
  try { const h = await env.WIRE.get(HALT_KEY, "json"); return h && h.day === utcDay(now) ? h : null; } catch (e) { return null; }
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
  const kv = env.WIRE;
  let s;
  try { s = rollDay(await kv.get(STATE_KEY, "json"), now); } catch (e) { return done({ ...out, skip: "KV read failed" }); }
  const halt = await activeHalt(env, now);
  if (halt) return done({ ...out, skip: `halted today: ${halt.reason}` });

  const st = s.q[k] || {};
  if (st.backoff_until && now < st.backoff_until) return done({ ...out, skip: `backing off until ${new Date(st.backoff_until).toISOString()} (${st.fails} failure(s), last HTTP ${st.last_status})` });

  const cap = capHit(s, k);
  if (cap) {
    const rec = { day: s.day, at: out.at, query: k, reason: cap, posts: s.posts, requests: s.requests, per: s.per };
    await kv.put(HALT_KEY, JSON.stringify(rec));
    out.halted = cap;
    out.alert = await alert(env, fetchFn, `RP Wire fast lane HALTED for the rest of ${s.day} UTC: ${cap}. posts ${s.posts}/${DAILY_POST_CAP}, requests ${s.requests}/${DAILY_REQUEST_CAP}.`);
    return done({ ...out, posts_today: s.posts, requests_today: s.requests });
  }

  // a request is about to be made: count it whatever the outcome
  s.requests += 1; s.per[k] = (s.per[k] || 0) + 1;
  const url = buildUrl(k, st, now);
  let r = null, err = null;
  try { r = await fetchFn(url, { headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}`, "User-Agent": "rpt-wire" } }); }
  catch (e) { err = String((e && e.message) || e).slice(0, 120); }
  const status = r ? r.status : 0;
  if (r && r.ok) {
    let j = {};
    try { j = await r.json(); } catch (e) { j = {}; }
    const data = Array.isArray(j.data) ? j.data : [], meta = j.meta || {};
    const billed = Number.isFinite(meta.result_count) ? meta.result_count : data.length;
    s.posts += billed;
    const seen = new Set(s.seen);
    let fresh = 0, dup = 0;
    for (const p of data) {
      if (!p || !p.id) continue;
      if (seen.has(p.id)) { dup++; continue; }
      seen.add(p.id); s.seen.push(p.id); fresh++;
      await kv.put(`wire:post:${p.id}`, JSON.stringify({ id: p.id, q: k, text: p.text, author_id: p.author_id, created_at: p.created_at, lang: p.lang,
        conversation_id: p.conversation_id, metrics: p.public_metrics, fetched_at: out.at }), { expirationTtl: POST_TTL_S });
    }
    if (s.seen.length > SEEN_KEEP) s.seen = s.seen.slice(-SEEN_KEEP);
    let newest = meta.newest_id || null;
    for (const p of data) if (p && p.id && (!newest || idGt(p.id, newest))) newest = p.id;
    const since = st.since_id && newest && !idGt(newest, st.since_id) ? st.since_id : newest || st.since_id || null;
    s.q[k] = { since_id: since, fails: 0, last_status: status, last_ok: out.at };
    Object.assign(out, { status, billed, stored: fresh, duplicates: dup, more: !!meta.next_token, since_id: since });
  } else {
    const fails = (st.fails || 0) + 1;
    const reset = r && r.headers && typeof r.headers.get === "function" ? Number(r.headers.get("x-rate-limit-reset")) : NaN;
    let mins;
    if (status === 429 || status >= 500 || !r) mins = backoffMin(k, fails, status, reset, now);
    else mins = BACKOFF_MAX_MIN; // 400/401/403: bad query, stale since_id or token problem; wait the longest and say so
    const next = { ...st, fails, last_status: status || "network", backoff_until: now + mins * 60000 };
    if (status === 400) delete next.since_id; // since_id older than 7 days is refused; restart from start_time
    s.q[k] = next;
    Object.assign(out, { status: status || "network", error: err || undefined, backoff_min: mins });
    if (status === 401 || status === 403) out.alert = await alert(env, fetchFn, `RP Wire fast lane: X API refused the ${k} query (HTTP ${status}); token missing scope, expired or out of credits?`);
  }
  out.posts_today = s.posts; out.requests_today = s.requests;
  await kv.put(STATE_KEY, JSON.stringify(s));
  return done(out);
}
