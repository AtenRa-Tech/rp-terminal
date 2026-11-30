// 30 Nov: RP Wire fast lane (worker/src/wire.js). Node only, NO network: X API and KV are mocked (any unmocked URL fails).
// Supervisor cases: query lengths <= 512, 300 billed-post cap + 384 request cap (halt + wire_halt + alert), since_id round-trip,
// first run without backfill, dedupe by post id, 429/5xx back-off without hammering, no-token quiet no-op, secrets never logged.
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '..'); const fails = [];
const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c ? '' : ' :: ' + JSON.stringify(x))); if (!c) fails.push(m); };
const NOW = Date.parse('2026-11-30T09:05:00Z'), MIN = 60000;
const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAX_TESTBEARER_never_logged', HB = 'https://hc-ping.com/11111111-2222-3333-4444-555555555555';
function kvMock(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])); const puts = [];
  return { m, puts, async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
    async put(k, v, o) { puts.push({ k, v, o }); m.set(k, v); } };
}
const post = (id, extra = {}) => ({ id: String(id), text: `post ${id}`, author_id: '42', created_at: '2026-11-30T09:04:00.000Z', ...extra });
function xMock(responses) {
  const calls = []; let i = 0;
  const f = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (url.startsWith(HB)) return { ok: true, status: 200 };
    if (!url.startsWith('https://api.x.com/2/tweets/search/recent?')) throw new Error('unmocked network call: ' + url);
    const r = responses[Math.min(i++, responses.length - 1)];
    if (r === 'throw') throw new Error('socket hang up');
    const hdr = r.headers || {};
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k) => (k in hdr ? String(hdr[k]) : null) }, json: async () => r.body };
  };
  return { f, calls };
}
const ok200 = (data, extra = {}) => ({ status: 200, body: { data, meta: { result_count: data.length, ...(data.length ? { newest_id: data.map((p) => p.id).sort((a, b) => (a.length - b.length) || (a < b ? -1 : 1)).pop() } : {}), ...extra } } });
(async () => {
  const W = await import(path.join(ROOT, 'worker/src/wire.js'));
  const I = await import(path.join(ROOT, 'worker/src/index.js'));
  const ENV = (kv, o = {}) => ({ X_BEARER_TOKEN: TOKEN, HEARTBEAT_URL: HB, WIRE: kv, ...o });
  async function run(k, env, responses, now = NOW) { const x = xMock(responses); const logs = []; const out = await W.wireTick(env, k, { fetch: x.f, now, log: (...a) => logs.push(a.join(' ')) }); return { out, calls: x.calls, logs: logs.join('\n'), xs: x.calls.filter((c) => c.url.startsWith('https://api.x.com/')), hb: x.calls.filter((c) => c.url.startsWith(HB)) }; }
  const noLeak = (r, kv) => !r.logs.includes(TOKEN) && ![...kv.m.values()].some((v) => v.includes(TOKEN)) && !r.hb.some((c) => String(c.body).includes(TOKEN) || JSON.stringify(c.headers).includes(TOKEN)) && r.calls.every((c) => c.url.startsWith('https://api.x.com/') || !JSON.stringify(c.headers).includes(TOKEN));
  const state = (kv) => JSON.parse(kv.m.get('wire:state'));

  // query lengths
  for (const [k, Q] of Object.entries(W.QUERIES)) ok(Q.q.length <= 512 && W.QUERY_MAX === 512, `${k} query is ${Q.q.length} chars (<= 512, X recent search self-serve limit)`, Q.q);
  ok(['swiftcommunity', 'chainlink', 'Strategy', 'saylor', 'The_DTCC'].every((a) => W.QUERIES.accounts.q.includes(`from:${a}`)), 'accounts query has the five from: accounts');
  ok(['Saylor', 'MicroStrategy', 'FOMC', 'Fed', 'Chainlink', 'BlackRock', 'Grayscale', 'Bitwise', 'Fidelity', 'ARK', 'ARKB'].every((w) => new RegExp(`(\\(| )${w.replace('$', '\\$')}( |\\))`).test(W.QUERIES.keywords.q)), 'keyword query has Saylor/Strategy/Fed/Chainlink/issuer words incl. ARK and ARKB');
  ok(W.QUERIES.accounts.daily_requests === 288 && W.QUERIES.keywords.daily_requests === 96 && W.DAILY_REQUEST_CAP === 384 && W.DAILY_POST_CAP === 300, 'caps: 288 + 96 = 384 requests, 300 billed posts a day');
  ok(1440 / W.QUERIES.accounts.interval_min === 288 && 1440 / W.QUERIES.keywords.interval_min === 96, 'intervals 5 / 15 min match 288 / 96 requests a day');
  ok(W.cronToQuery('*/5 * * * *') === 'accounts' && W.cronToQuery('1,16,31,46 * * * *') === 'keywords' && W.cronToQuery('7 * * * *') === null, 'cron -> query mapping (hourly cron stays the refresh tick)');
  const wt = fs.readFileSync(path.join(ROOT, 'worker/wrangler.toml'), 'utf8');
  ok(/\[\[kv_namespaces\]\]\s*\nbinding = "WIRE"\s*\nid = "8858cc7027874daba9cf614521718a90"/.test(wt) && !/X_BEARER_TOKEN\s*=/.test(wt), 'wrangler.toml binds KV RPT_WIRE as WIRE, no token in the file');

  // no token: quiet no-op
  { const kv = kvMock(); const r = await run('accounts', ENV(kv, { X_BEARER_TOKEN: undefined }), [ok200([post(1)])]);
    ok(r.calls.length === 0 && kv.puts.length === 0 && r.logs.split('\n').length === 1 && /X_BEARER_TOKEN not configured/.test(r.logs), 'no token: no X call, no KV write, one log line', r); }
  { const r = await run('keywords', { X_BEARER_TOKEN: '' }, [ok200([])]); ok(r.calls.length === 0 && /not configured/.test(r.out.skip), 'empty token, no KV binding: quiet no-op, no throw'); }
  { const r = await run('accounts', { X_BEARER_TOKEN: TOKEN }, [ok200([])]); ok(r.calls.length === 0 && /KV binding WIRE missing/.test(r.out.skip) && !r.logs.includes(TOKEN), 'token but no KV: no X call (cannot count against the cap), no leak'); }
  { const ps = []; const g = globalThis.fetch, cl = console.log; let n = 0, logged = ''; globalThis.fetch = async () => { n++; throw new Error('no network'); }; console.log = (...a) => { logged += a.join(' ') + '\n'; };
    try { await I.default.scheduled({ cron: '*/5 * * * *' }, { WIRE: kvMock() }, { waitUntil: (p) => ps.push(p) }); await Promise.all(ps); } finally { globalThis.fetch = g; console.log = cl; }
    ok(ps.length === 1 && n === 0 && /X_BEARER_TOKEN not configured/.test(logged) && logged.trim().split('\n').length === 1, 'scheduled("*/5"): wire tick runs, no token -> no fetch at all, one line', logged); }

  // first run: no backfill (start_time = now - interval, max_results 10, no since_id)
  const kv = kvMock();
  let r = await run('accounts', ENV(kv), [ok200([post('1863000000000000005'), post('1863000000000000003')])]);
  let u = new URL(r.xs[0].url);
  ok(!u.searchParams.has('since_id') && u.searchParams.get('start_time') === '2026-11-30T09:00:00Z' && u.searchParams.get('max_results') === '10' && u.searchParams.get('query') === W.QUERIES.accounts.q, 'first run: start_time = now - 5 min, max_results 10, no since_id', u.search);
  ok(!/expansions|user\.fields/.test(r.xs[0].url), 'no user expansions (users would be billed separately)');
  ok(r.xs[0].headers.Authorization === `Bearer ${TOKEN}` && noLeak(r, kv), 'token only in the api.x.com Authorization header; never logged or stored');
  ok(state(kv).q.accounts.since_id === '1863000000000000005' && r.out.stored === 2 && kv.m.has('wire:post:1863000000000000005') && kv.puts.find((p) => p.k === 'wire:post:1863000000000000005').o.expirationTtl === W.POST_TTL_S, 'newest id saved as since_id; posts stored in KV with a TTL', r.out);
  // since_id round-trip
  r = await run('accounts', ENV(kv), [ok200([post('1863000000000000009')])], NOW + 5 * MIN);
  u = new URL(r.xs[0].url);
  ok(u.searchParams.get('since_id') === '1863000000000000005' && !u.searchParams.has('start_time') && state(kv).q.accounts.since_id === '1863000000000000009', 'second run passes since_id from KV, then advances it', u.search);
  r = await run('accounts', ENV(kv), [ok200([])], NOW + 10 * MIN);
  ok(new URL(r.xs[0].url).searchParams.get('since_id') === '1863000000000000009' && state(kv).q.accounts.since_id === '1863000000000000009', 'empty result keeps since_id');
  ok(!('since_id' in (state(kv).q.keywords || {})), 'since_id is per query (keywords untouched)');
  r = await run('keywords', ENV(kv), [ok200([post('1863000000000000100')])], NOW + 11 * MIN);
  u = new URL(r.xs[0].url); ok(!u.searchParams.has('since_id') && u.searchParams.get('start_time') === '2026-11-30T09:01:00Z' && u.searchParams.get('query') === W.QUERIES.keywords.q, 'keywords first run: own start_time = now - 15 min');
  ok(W.idGt('1863000000000000010', '999999999999999999') && !W.idGt('1863000000000000009', '1863000000000000010'), 'post ids compared as big numbers (longer than 2^53)');

  // dedupe by post id
  { const kv2 = kvMock(); await run('accounts', ENV(kv2), [ok200([post('100'), post('101')])]);
    const before = kv2.puts.filter((p) => p.k.startsWith('wire:post:')).length;
    r = await run('accounts', ENV(kv2), [ok200([post('101'), post('102'), post('102')])], NOW + 5 * MIN);
    const after = kv2.puts.filter((p) => p.k.startsWith('wire:post:'));
    ok(before === 2 && after.length === 3 && r.out.stored === 1 && r.out.duplicates === 2 && after.filter((p) => p.k === 'wire:post:101').length === 1, 'dedupe: a post id already seen is never written twice', r.out);
    const st = state(kv2); ok(st.posts === 5, 'billed count still adds result_count (X bills what it returns)', st.posts); }

  // caps: 300 billed posts
  { const kv3 = kvMock({ 'wire:state': { ...W.freshState('2026-11-30'), posts: 285, requests: 40, per: { accounts: 30, keywords: 10 } } });
    r = await run('accounts', ENV(kv3), [ok200(Array.from({ length: 10 }, (_, i) => post(500 + i)))]);
    ok(r.xs.length === 1 && state(kv3).posts === 295, '285 + 10 billed: request allowed (stays <= 300)', state(kv3));
    r = await run('accounts', ENV(kv3), [ok200([post(600)])], NOW + 5 * MIN);
    const h = JSON.parse(kv3.m.get('wire_halt') || 'null');
    ok(r.xs.length === 0 && h && h.day === '2026-11-30' && /billed-post cap/.test(h.reason) && h.posts === 295, '295 billed: next request would pass 300 -> no X call, wire_halt written', h);
    ok(r.hb.length === 1 && r.hb[0].url === `${HB}/fail` && /HALTED/.test(r.hb[0].body) && !r.hb[0].body.includes(TOKEN) && r.out.alert === 'fail 200', 'halt pings HEARTBEAT_URL/fail with the reason (red alert)', r.out);
    r = await run('keywords', ENV(kv3), [ok200([post(601)])], NOW + 6 * MIN);
    ok(r.xs.length === 0 && r.hb.length === 0 && /halted today/.test(r.out.skip), 'after a halt: both queries stop for the day, no repeat ping from the 5-min cron');
    r = await run('accounts', ENV(kv3), [ok200([post(700)])], Date.parse('2026-12-01T00:00:00Z'));
    ok(r.xs.length === 1 && state(kv3).day === '2026-12-01' && state(kv3).posts === 1 && state(kv3).requests === 1, 'new UTC day: counters reset, lane resumes', state(kv3)); }
  // caps: 384 requests (total) and per-query shares
  { const kv4 = kvMock({ 'wire:state': { ...W.freshState('2026-11-30'), posts: 10, requests: 384, per: { accounts: 288, keywords: 96 } } });
    r = await run('keywords', ENV(kv4), [ok200([post(1)])]);
    ok(r.xs.length === 0 && /request cap reached \(384\/384\)/.test(JSON.parse(kv4.m.get('wire_halt')).reason), '384 requests: no X call, halt "daily request cap reached"'); }
  { const kv5 = kvMock({ 'wire:state': { ...W.freshState('2026-11-30'), posts: 10, requests: 300, per: { accounts: 288, keywords: 12 } } });
    r = await run('accounts', ENV(kv5), [ok200([post(1)])]);
    ok(r.xs.length === 0 && /accounts request cap reached \(288\/288\)/.test(JSON.parse(kv5.m.get('wire_halt')).reason), 'accounts share 288 reached: halt before the call'); }
  { const kv6 = kvMock(); let calls = 0; const x = xMock([ok200([post(9)])]); const f = async (...a) => { if (String(a[0]).includes('api.x.com')) calls++; return x.f(...a); };
    for (let i = 0; i < 400; i++) await W.wireTick(ENV(kv6, { HEARTBEAT_URL: undefined }), 'accounts', { fetch: f, now: NOW + i * 1000, log: () => {} });
    ok(calls === 288 && state(kv6).requests === 288 && JSON.parse(kv6.m.get('wire_halt')).reason.includes('288/288'), '400 accounts ticks in a day: exactly 288 X requests, then halted', calls); }
  { const kv7 = kvMock(); let calls = 0; const x = xMock([ok200(Array.from({ length: 10 }, (_, i) => post(i + 1)))]); const f = async (...a) => { if (String(a[0]).includes('api.x.com')) calls++; return x.f(...a); };
    for (let i = 0; i < 60; i++) await W.wireTick(ENV(kv7, { HEARTBEAT_URL: undefined }), 'keywords', { fetch: f, now: NOW + i * 1000, log: () => {} });
    ok(calls === 30 && state(kv7).posts === 300, 'full pages of 10: stops at exactly 300 billed posts (30 calls), never above', [calls, state(kv7).posts]); }

  // hourly tick carries the halt as a problem (heartbeat /fail all day)
  { const kv8 = kvMock({ wire_halt: { day: '2026-11-30', reason: 'daily request cap reached (384/384)' } });
    ok((await W.activeHalt({ WIRE: kv8 }, NOW)).reason.includes('384') && (await W.activeHalt({ WIRE: kv8 }, Date.parse('2026-12-01T00:07:00Z'))) === null && (await W.activeHalt({}, NOW)) === null, 'activeHalt: today only; none without KV'); }

  // 429 / 5xx back-off: no retry in the tick, skip until the back-off ends, then resume
  { const kv9 = kvMock();
    r = await run('accounts', ENV(kv9), [{ status: 429, headers: { 'x-rate-limit-reset': Math.floor((NOW + 12 * MIN) / 1000) }, body: {} }]);
    let q = state(kv9).q.accounts;
    ok(r.xs.length === 1 && q.fails === 1 && q.backoff_until === NOW + 12 * MIN && state(kv9).requests === 1, '429: one call only, back off until x-rate-limit-reset (12 min), request counted', q);
    r = await run('accounts', ENV(kv9), [ok200([post(1)])], NOW + 5 * MIN);
    ok(r.xs.length === 0 && /backing off/.test(r.out.skip), 'during back-off the 5-min cron makes no call');
    r = await run('accounts', ENV(kv9), [{ status: 503, body: {} }], NOW + 13 * MIN);
    q = state(kv9).q.accounts; ok(q.fails === 2 && q.backoff_until === NOW + 13 * MIN + 10 * MIN, '503 after a 429: back-off doubles (5 -> 10 min)', q);
    r = await run('accounts', ENV(kv9), ['throw'], NOW + 24 * MIN);
    q = state(kv9).q.accounts; ok(q.fails === 3 && q.backoff_until === NOW + 24 * MIN + 20 * MIN && r.out.status === 'network', 'network error: back-off 20 min, no throw', q);
    ok(W.backoffMin('accounts', 9, 500, NaN, NOW) === 60 && W.backoffMin('keywords', 1, 502, NaN, NOW) === 15 && W.backoffMin('accounts', 1, 429, NaN, NOW) === 5, 'back-off doubles from the interval, capped at 60 min; 429 without reset header uses the interval');
    r = await run('accounts', ENV(kv9), [ok200([post(2)])], NOW + 45 * MIN);
    q = state(kv9).q.accounts; ok(r.xs.length === 1 && q.fails === 0 && !q.backoff_until && q.since_id === '2', 'after the back-off: one call, success clears it', q);
    ok(noLeak(r, kv9), 'no token anywhere after the back-off run'); }
  { const kvA = kvMock({ 'wire:state': { ...W.freshState('2026-11-30'), q: { keywords: { since_id: '5' } } } });
    r = await run('keywords', ENV(kvA), [{ status: 400, body: { title: 'Invalid Request' } }]);
    const q = state(kvA).q.keywords; ok(!q.since_id && q.backoff_until === NOW + 60 * MIN && r.hb.length === 0, '400 (e.g. since_id older than 7 days): since_id dropped, 60 min wait, restarts from start_time', q);
    r = await run('accounts', ENV(kvA), [{ status: 401, body: {} }]);
    ok(r.hb.length === 1 && r.hb[0].url.endsWith('/fail') && /HTTP 401/.test(r.hb[0].body) && !r.hb[0].body.includes(TOKEN) && state(kvA).q.accounts.backoff_until === NOW + 60 * MIN, '401: heartbeat /fail, 60 min wait, no leak'); }

  // source hygiene
  const src = fs.readFileSync(path.join(ROOT, 'worker/src/wire.js'), 'utf8');
  ok(!/console\.(log|error|warn)\([^)]*X_BEARER_TOKEN/.test(src) && (src.match(/env\.X_BEARER_TOKEN/g) || []).length === 2 && !/AAAAAAAA/.test(src), 'wire.js reads X_BEARER_TOKEN only for the no-token check and the header; no literal token');
  ok(!/data\//.test(src.replace(/^\/\/.*$/gm, '')) && !/github\.io/.test(src), 'wire.js writes KV only (nothing to data/ or the site)');

  console.log(`twire: ${fails.length} FAILS`); console.log(`FAILS: ${fails.length}`); process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.log('FAIL twire crashed: ' + (e && e.stack)); console.log('FAILS: 1'); process.exit(1); });
