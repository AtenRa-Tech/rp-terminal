// 30 Nov: RP Wire fast lane (worker/src/wire.js). Node only, NO network: X API, GitHub dispatch and KV are mocked (any unmocked URL fails).
// Supervisor + team-vote cases: query lengths <= 512; split caps (accounts 100 / keywords 200 billed posts, 298 / 96 requests) and no
// starvation of the accounts lane; accounts catch-up pagination to since_id; halt + red alert instead of a silent skip; wire-halt.yml
// dispatched at most once per UTC day (also for 401/403); since_id round-trip; first run without backfill; dedupe; 429/5xx back-off;
// no-token quiet no-op; wire-halt.yml triggers (workflow_dispatch only); secrets never logged or stored; first-week daily reserve-usage
// log (read-only on the hourly tick); issuer accounts Grayscale, Bitwise, 21shares_us, vaneck_us, DigitalAssets.
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '..'); const fails = [];
const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c ? '' : ' :: ' + JSON.stringify(x))); if (!c) fails.push(m); };
const NOW = Date.parse('2026-11-30T09:05:00Z'), MIN = 60000;
const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAX_TESTBEARER_never_logged', GHT = 'github_pat_TESTTOKEN_never_logged', HB = 'https://hc-ping.com/11111111-2222-3333-4444-555555555555';
const DISPATCH = 'https://api.github.com/repos/AtenRa-Tech/rp-terminal/actions/workflows/wire-halt.yml/dispatches';
function kvMock(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])); const puts = [];
  return { m, puts, async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
    async put(k, v, o) { puts.push({ k, v, o }); m.set(k, v); } };
}
const post = (id) => ({ id: String(id), text: `post ${id}`, author_id: '42', created_at: '2026-11-30T09:04:00.000Z' });
const big = (n) => String(1863000000000000000n + BigInt(n));
// page(ids, next): X answers newest first
const page = (ids, next) => ({ status: 200, body: { data: ids.map(post), meta: { result_count: ids.length, ...(ids.length ? { newest_id: ids[0], oldest_id: ids[ids.length - 1] } : {}), ...(next ? { next_token: next } : {}) } } });
function net(responses, gh = 204) {
  const calls = []; let i = 0;
  const f = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (url.startsWith(HB)) return { ok: true, status: 200 };
    if (url === DISPATCH && init.method === 'POST') return { ok: gh >= 200 && gh < 300, status: gh };
    if (!url.startsWith('https://api.x.com/2/tweets/search/recent?')) throw new Error('unmocked network call: ' + url);
    const r = responses[Math.min(i++, responses.length - 1)];
    if (r === 'throw') throw new Error('socket hang up');
    const hdr = r.headers || {};
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k) => (k in hdr ? String(hdr[k]) : null) }, json: async () => JSON.parse(JSON.stringify(r.body)) };
  };
  return { f, calls };
}
(async () => {
  const W = await import(path.join(ROOT, 'worker/src/wire.js'));
  const I = await import(path.join(ROOT, 'worker/src/index.js'));
  const ENV = (kv, o = {}) => ({ X_BEARER_TOKEN: TOKEN, GH_TOKEN: GHT, HEARTBEAT_URL: HB, REPO: 'AtenRa-Tech/rp-terminal', REF: 'main', WIRE: kv, ...o });
  async function run(k, env, responses, now = NOW, gh = 204) {
    const x = net(responses, gh); const logs = []; const out = await W.wireTick(env, k, { fetch: x.f, now, log: (...a) => logs.push(a.join(' ')) });
    return { out, calls: x.calls, logs: logs.join('\n'), xs: x.calls.filter((c) => c.url.startsWith('https://api.x.com/')), hb: x.calls.filter((c) => c.url.startsWith(HB)), gh: x.calls.filter((c) => c.url === DISPATCH) };
  }
  const noLeak = (r, kv) => !r.logs.includes(TOKEN) && !r.logs.includes(GHT) && ![...kv.m.values()].some((v) => v.includes(TOKEN) || v.includes(GHT))
    && r.calls.every((c) => (c.url.startsWith('https://api.x.com/') || !JSON.stringify(c.headers).includes(TOKEN)) && (c.url.startsWith('https://api.github.com/') || !JSON.stringify(c.headers).includes(GHT)) && !String(c.body || '').includes(TOKEN) && !String(c.body || '').includes(GHT));
  const state = (kv) => JSON.parse(kv.m.get('wire:state'));
  const halt = (kv, k) => JSON.parse(kv.m.get(`wire_halt:${k}`) || 'null');
  const st0 = (o = {}) => ({ ...W.freshState('2026-11-30'), ...o });

  // query lengths, caps, crons
  for (const [k, Q] of Object.entries(W.QUERIES)) ok(Q.q.length <= 512 && W.QUERY_MAX === 512, `${k} query is ${Q.q.length} chars (<= 512, X recent search self-serve limit)`, Q.q);
  const ORIG = ['swiftcommunity', 'chainlink', 'Strategy', 'saylor', 'The_DTCC'];
  const ISSUERS = ['Grayscale', 'Bitwise', '21shares_us', 'vaneck_us', 'DigitalAssets'];
  ok([...ORIG, ...ISSUERS].every((a) => W.QUERIES.accounts.q.includes(`from:${a}`)), 'accounts query has the original five plus Grayscale, Bitwise, 21shares_us, vaneck_us and DigitalAssets');
  ok(ISSUERS.every((a) => W.QUERIES.keywords.q.includes(`-from:${a}`)), 'keyword query excludes the issuer / Fidelity accounts (they are read on the accounts lane)');
  ok(W.QUERIES.accounts.q.includes('from:vaneck_us') && !/from:vaneck(?!_us)/.test(W.QUERIES.accounts.q), 'VanEck is from:vaneck_us only (not the @vaneck lookalike)');
  ok(W.ACCOUNTS.length === 10 && W.ACCOUNTS.includes('DigitalAssets') && !W.ACCOUNTS.some((a) => a.toLowerCase() === 'vaneck'), '10 accounts; Fidelity Digital Assets handle is DigitalAssets; no bare vaneck');
  ok(['Saylor', 'MicroStrategy', 'FOMC', 'Fed', 'Chainlink', 'BlackRock', 'Grayscale', 'Bitwise', 'Fidelity', 'ARK', 'ARKB'].every((w) => new RegExp(`(\\(| )${w.replace('$', '\\$')}( |\\))`).test(W.QUERIES.keywords.q)), 'keyword query has Saylor/Strategy/Fed/Chainlink/issuer words incl. ARK and ARKB');
  ok(W.QUERIES.accounts.daily_posts === 100 && W.QUERIES.keywords.daily_posts === 200 && W.DAILY_POST_CAP === 300, 'split post caps: accounts 100 + keywords 200 = 300');
  ok(W.QUERIES.accounts.daily_requests === 298 && W.QUERIES.keywords.daily_requests === 96 && W.DAILY_REQUEST_CAP === 394, 'request caps: accounts 288 runs + 10 catch-up pages (100 posts / 10) = 298, keywords 96, total 394');
  ok(1440 / W.QUERIES.accounts.interval_min === W.QUERIES.accounts.runs_per_day && 1440 / W.QUERIES.keywords.interval_min === W.QUERIES.keywords.runs_per_day, 'intervals 5 / 15 min = 288 / 96 runs a day');
  ok(W.QUERIES.accounts.paginate === true && W.QUERIES.keywords.paginate === false, 'accounts lane paginates, keywords lane reads one page');
  ok(W.cronToQuery('*/5 * * * *') === 'accounts' && W.cronToQuery('1,16,31,46 * * * *') === 'keywords' && W.cronToQuery('7 * * * *') === null, 'cron -> query mapping (hourly cron stays the refresh tick)');
  const wt = fs.readFileSync(path.join(ROOT, 'worker/wrangler.toml'), 'utf8');
  ok(/\[\[kv_namespaces\]\]\s*\nbinding = "WIRE"\s*\nid = "8858cc7027874daba9cf614521718a90"/.test(wt) && !/X_BEARER_TOKEN\s*=/.test(wt), 'wrangler.toml binds KV RPT_WIRE as WIRE, no token in the file');

  // wire-halt.yml: workflow_dispatch only (never push / PR / schedule), reason input, red on purpose, no permissions
  { const y = fs.readFileSync(path.join(ROOT, '.github/workflows/wire-halt.yml'), 'utf8');
    const { execFileSync } = require('child_process');
    const on = JSON.parse(execFileSync('python3', ['-c', 'import yaml,json,sys; w=yaml.safe_load(open(sys.argv[1])); print(json.dumps({"on": w.get(True) or w.get("on"), "perm": w.get("permissions"), "jobs": w["jobs"]}))', path.join(ROOT, '.github/workflows/wire-halt.yml')], { encoding: 'utf8' }));
    ok(Object.keys(on.on).join() === 'workflow_dispatch', 'wire-halt.yml triggers: workflow_dispatch only (no push, pull_request, schedule)', Object.keys(on.on));
    ok(on.on.workflow_dispatch.inputs.reason && on.on.workflow_dispatch.inputs.reason.required === true, 'wire-halt.yml has a required reason input');
    const steps = Object.values(on.jobs).flatMap((j) => j.steps || []);
    ok(steps.length === 1 && !steps[0].uses && /exit 1\s*$/.test(steps[0].run) && steps[0].env.REASON === '${{ inputs.reason }}' && !/\$\{\{/.test(steps[0].run), 'wire-halt.yml: one step, prints the reason (via env, no inline expression) and exits 1');
    ok(JSON.stringify(on.perm) === '{}' && !/secrets\./.test(y) && !/actions\/checkout/.test(y), 'wire-halt.yml: no permissions, no secrets, no checkout');
    const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    ok(!/wire-halt/.test(ci.replace(/^\s*- name:.*$/gm, '').replace(/run: node tests\/twire\.js/, '')), 'ci.yml never calls or dispatches wire-halt.yml'); }

  // no token: quiet no-op
  { const kv = kvMock(); const r = await run('accounts', ENV(kv, { X_BEARER_TOKEN: undefined }), [page([big(1)])]);
    ok(r.calls.length === 0 && kv.puts.length === 0 && r.logs.split('\n').length === 1 && /X_BEARER_TOKEN not configured/.test(r.logs), 'no token: no X call, no KV write, no dispatch, one log line', r); }
  { const r = await run('keywords', { X_BEARER_TOKEN: '' }, [page([])]); ok(r.calls.length === 0 && /not configured/.test(r.out.skip), 'empty token, no KV binding: quiet no-op, no throw'); }
  { const r = await run('accounts', { X_BEARER_TOKEN: TOKEN }, [page([])]); ok(r.calls.length === 0 && /KV binding WIRE missing/.test(r.out.skip) && !r.logs.includes(TOKEN), 'token but no KV: no X call (cannot count against the cap), no leak'); }
  { const ps = []; const g = globalThis.fetch, cl = console.log; let n = 0, logged = ''; globalThis.fetch = async () => { n++; throw new Error('no network'); }; console.log = (...a) => { logged += a.join(' ') + '\n'; };
    try { await I.default.scheduled({ cron: '*/5 * * * *' }, { WIRE: kvMock(), GH_TOKEN: GHT }, { waitUntil: (p) => ps.push(p) }); await Promise.all(ps); } finally { globalThis.fetch = g; console.log = cl; }
    ok(ps.length === 1 && n === 0 && /X_BEARER_TOKEN not configured/.test(logged) && logged.trim().split('\n').length === 1, 'scheduled("*/5"): wire tick runs, no token -> no fetch at all, one line', logged); }

  // first run (no backfill) + since_id round-trip
  const kv = kvMock();
  let r = await run('accounts', ENV(kv), [page([big(5), big(3)])]);
  let u = new URL(r.xs[0].url);
  ok(!u.searchParams.has('since_id') && u.searchParams.get('start_time') === '2026-11-30T09:00:00Z' && u.searchParams.get('max_results') === '10' && u.searchParams.get('query') === W.QUERIES.accounts.q, 'first run: start_time = now - 5 min, max_results 10, no since_id', u.search);
  ok(!/expansions|user\.fields/.test(r.xs[0].url), 'no user expansions (users would be billed separately)');
  ok(r.xs[0].headers.Authorization === `Bearer ${TOKEN}` && noLeak(r, kv), 'X token only in the api.x.com Authorization header; never logged or stored');
  ok(state(kv).q.accounts.since_id === big(5) && r.out.stored === 2 && kv.puts.find((p) => p.k === `wire:post:${big(5)}`).o.expirationTtl === W.POST_TTL_S, 'newest id saved as since_id; posts stored in KV with a TTL', r.out);
  r = await run('accounts', ENV(kv), [page([big(9)])], NOW + 5 * MIN);
  u = new URL(r.xs[0].url);
  ok(u.searchParams.get('since_id') === big(5) && !u.searchParams.has('start_time') && state(kv).q.accounts.since_id === big(9), 'second run passes since_id from KV, then advances it', u.search);
  r = await run('accounts', ENV(kv), [page([])], NOW + 10 * MIN);
  ok(new URL(r.xs[0].url).searchParams.get('since_id') === big(9) && state(kv).q.accounts.since_id === big(9), 'empty result keeps since_id');
  ok(!('since_id' in (state(kv).q.keywords || {})), 'since_id is per query (keywords untouched)');
  r = await run('keywords', ENV(kv), [page([big(100)])], NOW + 11 * MIN);
  u = new URL(r.xs[0].url); ok(!u.searchParams.has('since_id') && u.searchParams.get('start_time') === '2026-11-30T09:01:00Z' && u.searchParams.get('query') === W.QUERIES.keywords.q, 'keywords first run: own start_time = now - 15 min');
  ok(W.idGt('1863000000000000010', '999999999999999999') && !W.idGt('1863000000000000009', '1863000000000000010'), 'post ids compared as big numbers (longer than 2^53)');

  // accounts catch-up pagination: full pages with next_token are followed in the same run down to since_id
  { const kvP = kvMock({ 'wire:state': st0({ q: { accounts: { since_id: big(0) } } }) });
    const p1 = Array.from({ length: 10 }, (_, i) => big(25 - i)), p2 = Array.from({ length: 10 }, (_, i) => big(15 - i)), p3 = [big(5), big(4), big(3)];
    r = await run('accounts', ENV(kvP), [page(p1, 'T2'), page(p2, 'T3'), page(p3)]);
    const us = r.xs.map((c) => new URL(c.url).searchParams);
    ok(r.xs.length === 3 && us.every((p) => p.get('since_id') === big(0)) && !us[0].has('next_token') && us[1].get('next_token') === 'T2' && us[2].get('next_token') === 'T3', 'accounts: full pages -> follows next_token (T2, T3) with the same since_id until X stops paging', us.map(String));
    const S = state(kvP);
    ok(S.q.accounts.since_id === big(25) && S.posts.accounts === 23 && S.requests.accounts === 3 && r.out.stored === 23 && r.out.pages === 3 && !r.gh.length, 'catch-up: 23 posts stored, since_id = newest of page 1, 3 requests counted, no alert', [S, r.out]); }
  { const kvK = kvMock();
    r = await run('keywords', ENV(kvK), [page(Array.from({ length: 10 }, (_, i) => big(50 - i)), 'TK')]);
    ok(r.xs.length === 1 && r.out.more === true && state(kvK).q.keywords.since_id === big(50), 'keywords: one page per run even with next_token (older posts skipped by design)'); }

  // halt instead of a silent skip: the accounts share runs out mid-catch-up
  { const kvH = kvMock({ 'wire:state': st0({ posts: { accounts: 80, keywords: 0 }, requests: { accounts: 40, keywords: 0 }, q: { accounts: { since_id: big(0) } } }) });
    const p1 = Array.from({ length: 10 }, (_, i) => big(40 - i)), p2 = Array.from({ length: 10 }, (_, i) => big(30 - i));
    r = await run('accounts', ENV(kvH), [page(p1, 'T2'), page(p2, 'T3'), page([big(9)])]);
    const h = halt(kvH, 'accounts');
    ok(r.xs.length === 2 && h && /during catch-up/.test(h.reason) && h.gap.after === big(0) && h.gap.before === big(21), '80 + 10 + 10 = 100: third page would pass the share -> halt, gap (since_id .. oldest read) recorded, not skipped silently', h);
    ok(state(kvH).posts.accounts === 100 && state(kvH).q.accounts.since_id === big(40), 'halted catch-up keeps what it read and never passes 100', state(kvH));
    ok(r.gh.length === 1 && JSON.parse(r.gh[0].body).ref === 'main' && /accounts lane HALTED.*not read/.test(JSON.parse(r.gh[0].body).inputs.reason) && r.gh[0].headers.Authorization === `Bearer ${GHT}`, 'halt dispatches wire-halt.yml on main with the reason (GH_TOKEN only to api.github.com)', r.gh.map((c) => c.body));
    ok(r.hb.length === 1 && r.hb[0].url === `${HB}/fail` && noLeak(r, kvH), 'halt also pings HEARTBEAT_URL/fail; no secret anywhere');
    r = await run('accounts', ENV(kvH), [page([big(99)])], NOW + 5 * MIN);
    ok(r.xs.length === 0 && r.gh.length === 0 && /halted today/.test(r.out.skip), 'after the halt: accounts lane makes no call and does not alert again'); }

  // split caps and no starvation: keywords exhausting its 200 never stops the accounts lane
  { const kvS = kvMock(); let x = 0;
    for (let i = 0; i < 40; i++) { const rr = await run('keywords', ENV(kvS), [page(Array.from({ length: 10 }, (_, j) => big(1000 + i * 10 + j)))], NOW + i * 1000); x += rr.xs.length; }
    const S = state(kvS);
    ok(x === 20 && S.posts.keywords === 200 && S.posts.accounts === 0 && /keywords billed-post share/.test(halt(kvS, 'keywords').reason), 'keywords: full pages stop at exactly 200 billed posts (20 calls), then halt', [x, S.posts]);
    r = await run('accounts', ENV(kvS), [page([big(5000)])], NOW + 60 * 1000);
    ok(r.xs.length === 1 && state(kvS).posts.accounts === 1 && !halt(kvS, 'accounts'), 'no starvation: accounts lane still reads after keywords used its whole share');
    let y = 0; for (let i = 0; i < 400; i++) { const rr = await run('accounts', ENV(kvS), [page([big(6000 + i)])], NOW + (100 + i) * 1000); y += rr.xs.length; }
    // X recent search takes max_results >= 10, so a request can return up to 10 billed posts: the cap check refuses a request that COULD pass 100, i.e. the lane stops at 91 here (never 101+)
    ok(y === 90 && state(kvS).posts.accounts === 91 && /accounts billed-post share would be passed \(91 \+ up to 10 of 100\)/.test(halt(kvS, 'accounts').reason), 'accounts share 100 is its own and never passed: one post a run -> halts at 91 (next page could return 10), keywords untouched', [y, state(kvS).posts, halt(kvS, 'accounts')]); }
  { const kvR = kvMock(); let n = 0;
    for (let i = 0; i < 400; i++) { const rr = await run('accounts', ENV(kvR), [page([])], NOW + i * 1000); n += rr.xs.length; }
    ok(n === 298 && state(kvR).requests.accounts === 298 && /accounts request share reached \(298\/298\)/.test(halt(kvR, 'accounts').reason), '400 empty accounts runs in a day: exactly 298 requests, then halt', n); }
  { const kvR2 = kvMock({ 'wire:state': st0({ requests: { accounts: 0, keywords: 96 } }) });
    r = await run('keywords', ENV(kvR2), [page([big(1)])]);
    ok(r.xs.length === 0 && /keywords request share reached \(96\/96\)/.test(halt(kvR2, 'keywords').reason), 'keywords request share 96: halt before the call');
    r = await run('accounts', ENV(kvR2), [page([big(2)])]);
    ok(r.xs.length === 1, 'accounts lane unaffected by the keywords request halt'); }

  // alert at most once per UTC day (halts of both lanes and 401/403 share it); new day resets everything
  { const kvA = kvMock({ 'wire:state': st0({ posts: { accounts: 100, keywords: 200 } }) });
    r = await run('keywords', ENV(kvA), [page([])]);
    const r2 = await run('accounts', ENV(kvA), [page([])], NOW + MIN);
    ok(r.gh.length === 1 && r2.gh.length === 0 && r2.out.alert.workflow === 'already alerted today' && halt(kvA, 'accounts') && halt(kvA, 'keywords'), 'two halts the same UTC day: wire-halt.yml dispatched once (KV wire:alert:<day>)', [r.out, r2.out]);
    const r3 = await run('accounts', ENV(kvA), [{ status: 401, body: {} }], Date.parse('2026-12-01T00:00:00Z'));
    ok(r3.xs.length === 1 && state(kvA).day === '2026-12-01' && r3.gh.length === 1 && /HTTP 401/.test(JSON.parse(r3.gh[0].body).inputs.reason), 'new UTC day: counters and halts reset; a 401 dispatches the day\'s one alert', r3.out);
    const r4 = await run('keywords', ENV(kvA), [{ status: 403, body: {} }], Date.parse('2026-12-01T00:01:00Z'));
    ok(r4.gh.length === 0 && r4.hb.length === 1 && state(kvA).q.keywords.backoff_until === Date.parse('2026-12-01T00:01:00Z') + 60 * MIN, '403 later that day: no second dispatch (heartbeat still pinged), 60 min wait'); }
  { const kvF = kvMock({ 'wire:state': st0({ posts: { accounts: 100, keywords: 0 } }) });
    r = await run('accounts', ENV(kvF), [page([])], NOW, 500);
    ok(r.gh.length === 1 && r.out.alert.workflow === 'dispatch failed (HTTP 500)' && kvF.m.has('wire:alert:2026-11-30'), 'dispatch refused: reported in the log line; still counts as today\'s one alert (never retried in a loop)');
    const kvN = kvMock({ 'wire:state': st0({ posts: { accounts: 100, keywords: 0 } }) });
    r = await run('accounts', ENV(kvN, { GH_TOKEN: undefined }), [page([])]);
    ok(r.gh.length === 0 && /GH_TOKEN not set/.test(r.out.alert.workflow) && halt(kvN, 'accounts'), 'no GH_TOKEN: halt still written in KV, no dispatch attempted'); }

  // hourly tick sees both lanes' halts
  { const kv8 = kvMock({ 'wire_halt:accounts': { day: '2026-11-30', reason: 'a' }, 'wire_halt:keywords': { day: '2026-11-29', reason: 'old' } });
    const hs = await W.activeHalts({ WIRE: kv8 }, NOW);
    ok(hs.length === 1 && hs[0].reason === 'a' && (await W.activeHalts({ WIRE: kv8 }, Date.parse('2026-12-01T00:07:00Z'))).length === 0 && (await W.activeHalts({}, NOW)).length === 0, 'activeHalts: today only, per lane; none without KV'); }

  // dedupe by post id
  { const kv2 = kvMock(); await run('accounts', ENV(kv2), [page(['101', '100'])]);
    const before = kv2.puts.filter((p) => p.k.startsWith('wire:post:')).length;
    r = await run('accounts', ENV(kv2), [page(['102', '102', '101'])], NOW + 5 * MIN);
    const after = kv2.puts.filter((p) => p.k.startsWith('wire:post:'));
    ok(before === 2 && after.length === 3 && r.out.stored === 1 && r.out.duplicates === 2 && after.filter((p) => p.k === 'wire:post:101').length === 1, 'dedupe: a post id already seen is never written twice', r.out);
    ok(state(kv2).posts.accounts === 5, 'billed count still adds result_count (X bills what it returns)'); }

  // 429 / 5xx back-off: no retry in the run, skip until the back-off ends, then resume
  { const kv9 = kvMock();
    r = await run('accounts', ENV(kv9), [{ status: 429, headers: { 'x-rate-limit-reset': Math.floor((NOW + 12 * MIN) / 1000) }, body: {} }]);
    let q = state(kv9).q.accounts;
    ok(r.xs.length === 1 && q.fails === 1 && q.backoff_until === NOW + 12 * MIN && state(kv9).requests.accounts === 1 && !r.gh.length, '429: one call only, back off until x-rate-limit-reset (12 min), request counted, no alert', q);
    r = await run('accounts', ENV(kv9), [page([big(1)])], NOW + 5 * MIN);
    ok(r.xs.length === 0 && /backing off/.test(r.out.skip), 'during back-off the 5-min cron makes no call');
    r = await run('accounts', ENV(kv9), [{ status: 503, body: {} }], NOW + 13 * MIN);
    q = state(kv9).q.accounts; ok(q.fails === 2 && q.backoff_until === NOW + 13 * MIN + 10 * MIN, '503 after a 429: back-off doubles (5 -> 10 min)', q);
    r = await run('accounts', ENV(kv9), ['throw'], NOW + 24 * MIN);
    q = state(kv9).q.accounts; ok(q.fails === 3 && q.backoff_until === NOW + 24 * MIN + 20 * MIN && r.out.status === 'network', 'network error: back-off 20 min, no throw', q);
    ok(W.backoffMin('accounts', 9, 500, NaN, NOW) === 60 && W.backoffMin('keywords', 1, 502, NaN, NOW) === 15 && W.backoffMin('accounts', 1, 429, NaN, NOW) === 5, 'back-off doubles from the interval, capped at 60 min; 429 without reset header uses the interval');
    r = await run('accounts', ENV(kv9), [page([big(2)])], NOW + 45 * MIN);
    q = state(kv9).q.accounts; ok(r.xs.length === 1 && q.fails === 0 && !q.backoff_until && q.since_id === big(2), 'after the back-off: one call, success clears it', q);
    ok(noLeak(r, kv9), 'no token anywhere after the back-off run'); }
  { const kvC = kvMock({ 'wire:state': st0({ q: { accounts: { since_id: big(0) } } }) });
    r = await run('accounts', ENV(kvC), [page(Array.from({ length: 10 }, (_, i) => big(30 - i)), 'T2'), { status: 503, body: {} }]);
    const q = state(kvC).q.accounts;
    ok(r.xs.length === 2 && q.since_id === big(0) && q.fails === 1 && kvC.m.has(`wire:post:${big(30)}`), '5xx mid-catch-up: page 1 kept, since_id NOT advanced (next run re-reads the gap, deduped), back-off', q); }
  { const kvB = kvMock({ 'wire:state': st0({ q: { keywords: { since_id: '5' } } }) });
    r = await run('keywords', ENV(kvB), [{ status: 400, body: { title: 'Invalid Request' } }]);
    const q = state(kvB).q.keywords; ok(!q.since_id && q.backoff_until === NOW + 60 * MIN && r.gh.length === 0, '400 (e.g. since_id older than 7 days): since_id dropped, 60 min wait, restarts from start_time, no alert', q); }

  // first-week daily reserve-usage logging (hourly tick is read-only; nothing under data/)
  ok(W.USAGE_LOG_DAYS === 7 && W.addUtcDays('2026-12-07', 7) === '2026-12-14', 'reserve usage window is 7 UTC days');
  ok(W.reserveUsageLine({ day: '2026-12-08', posts: { accounts: 12, keywords: 40 } }) === 'RP Wire reserve 2026-12-08 UTC: accounts 12/100 billed posts, keywords 40/200. If usage nears the cap, the issuers move back to the keywords lane first.', 'reserve line names both lanes against the 100 / 200 caps and the issuer-move-back rule');
  { const kvU = kvMock();
    r = await run('accounts', ENV(kvU), [page([big(1)])]);
    ok(state(kvU).usage_log_start === '2026-11-30', 'first live wire tick starts the 7-day usage-log window', state(kvU));
    const puts = kvU.puts.length;
    const line = await W.reserveUsageForLog(ENV(kvU), NOW);
    ok(line === W.reserveUsageLine(state(kvU)) && /accounts 1\/100/.test(line) && /keywords 0\/200/.test(line) && kvU.puts.length === puts, 'hourly-style read logs today\'s totals and does not write KV', line);
    ok(W.shouldLogReserveUsage(state(kvU), '2026-11-30') && W.shouldLogReserveUsage(state(kvU), '2026-12-06') && !W.shouldLogReserveUsage(state(kvU), '2026-12-07'), 'window is start through start+6; the 8th UTC day does not log');
    const rolled = W.rollDay(state(kvU), Date.parse('2026-12-01T00:07:00Z'));
    ok(rolled.usage_log_start === '2026-11-30' && rolled.day === '2026-12-01' && rolled.posts.accounts === 0, 'usage_log_start survives the UTC day roll; daily counters reset');
    ok((await W.reserveUsageForLog(ENV(kvU), Date.parse('2026-12-01T00:07:00Z'))) === 'RP Wire reserve 2026-12-01 UTC: accounts 0/100 billed posts, keywords 0/200. If usage nears the cap, the issuers move back to the keywords lane first.', 'next UTC day still in the first week: logs the new day\'s counters (0 until that day\'s fetches)');
    ok((await W.reserveUsageForLog(ENV(kvU), Date.parse('2026-12-07T00:07:00Z'))) === null, 'after the first week reserveUsageForLog is silent');
    ok((await W.reserveUsageForLog({}, NOW)) === null && (await W.reserveUsageForLog({ WIRE: kvMock() }, NOW)) === null, 'no log without a started window or without KV');
    ok(noLeak(r, kvU), 'usage log has no token'); }

  // source hygiene
  const src = fs.readFileSync(path.join(ROOT, 'worker/src/wire.js'), 'utf8');
  ok(!/console\.(log|error|warn)\([^)]*(X_BEARER_TOKEN|GH_TOKEN)/.test(src) && !/AAAAAAAA|github_pat_|ghp_/.test(src), 'wire.js never logs a token; no literal token');
  ok(!/data\//.test(src.replace(/^\s*\/\/.*$/gm, '')) && !/github\.io/.test(src), 'wire.js writes KV only (nothing to data/ or the site)');

  console.log(`twire: ${fails.length} FAILS`); console.log(`FAILS: ${fails.length}`); process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.log('FAIL twire crashed: ' + (e && e.stack)); console.log('FAILS: 1'); process.exit(1); });
