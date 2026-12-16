// 10 Dec: Free Wire (worker/src/freewire.js): official primary sources -> KV RPT_WIRE. Node only, NO network: every fetch is mocked from tests/fixtures/freewire (saved feeds), KV is a fake that counts reads and writes.
// Covers parsing (EDGAR atom x2, RSS, Chainlink Webflow cards, DTCC badge), crypto filter, topic tagging, dedupe, "unchanged poll = zero KV writes", one batched write per tick,
// worst-case writes a day, subrequest budget (<= 50 on the free plan), cadence, retention, BREAKING eligibility, cron wiring.
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '..'), FX = path.join(__dirname, 'fixtures', 'freewire'); const fails = [];
const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c ? '' : ' :: ' + JSON.stringify(x))); if (!c) fails.push(m); };
const fx = (n) => fs.readFileSync(path.join(FX, n), 'utf8');
const NOW = Date.parse('2026-12-10T07:30:00Z'), TICK = 300000;
const RES = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body, body: null });

function fakeKV() {
  const m = new Map(); const kv = { puts: 0, gets: 0, putLog: [],
    get: async (k, t) => { kv.gets++; const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
    put: async (k, v) => { kv.puts++; kv.putLog.push(k); m.set(k, v); }, raw: m };
  return kv;
}
// URL -> fixture body. world.feeds overrides per URL; unknown URLs fail the test.
function mockFetch(world = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, t: Date.now(), headers: init.headers || {} });
    if (world.fail && world.fail.some((p) => url.includes(p))) return RES('', 503);
    if (world.over && world.over[url] != null) return RES(world.over[url]);
    if (url.includes('getcurrent&type=S-1')) return RES(fx('edgar_current_s1.xml'));
    if (url.includes('getcurrent&type=8-A12B')) return RES(fx('edgar_current_s1.xml').replace(/<entry>[\s\S]*<\/entry>/, ''));
    if (url.includes('CIK=0001050446')) return RES(fx('edgar_company_mstr_8k.xml'));
    if (url.includes('CIK=0001852025')) return RES(fx('edgar_company_glnk.xml'));
    if (url.includes('browse-edgar?action=getcompany')) return RES(fx('edgar_company_glnk.xml').replace(/<entry>[\s\S]*<\/entry>/, ''));
    if (url === 'https://chain.link/press-releases') return RES(fx('chainlink_press.html'));
    if (url === 'https://chain.link/blog') return RES(fx('chainlink_blog.html'));
    if (url === 'https://www.dtcc.com/press-releases') return RES(fx('dtcc_press.html'));
    if (/^https:\/\/www\.dtcc\.com\/press-releases\/2026\//.test(url)) return RES(fx('dtcc_article.html'));
    if (url.includes('federalreserve.gov')) return RES(fx('fed_monetary.xml'));
    if (url.includes('sec.gov/news/pressreleases.rss')) return RES(fx('sec_press.rss'));
    throw new Error('unmocked network call: ' + url);
  };
  return { f, calls };
}
(async () => {
  const F = await import(path.join(ROOT, 'worker/src/freewire.js'));
  const W = await import(path.join(ROOT, 'worker/src/index.js'));
  const quiet = () => {};
  const allDue = F.SOURCES.map((s) => ({ ...s, every: 1, offset: 0 }));

  // ---- parsing
  const cur = F.parseEdgarCurrent(fx('edgar_current_s1.xml'));
  ok(cur.length === 6 && cur[0].form === 'S-1/A' && /^0001493152-26-056063$/.test(cur[0].key) && cur[0].published === Date.parse('2026-12-09T22:22:18Z'), 'EDGAR getcurrent: 6 entries, form, accession as key, -05:00 converted to UTC', cur[0]);
  ok(cur[3].title === 'Fidelity Chainlink Trust: S-1 filed' && cur[3].published === Date.parse('2026-12-09T21:05:00Z') && cur[3].url.startsWith('https://www.sec.gov/Archives/edgar/data/2199001/'), 'EDGAR getcurrent: title, UTC time and primary filing URL of a Chainlink trust S-1', cur[3]);
  const mstr = F.parseEdgarCompany(fx('edgar_company_mstr_8k.xml'));
  ok(mstr.length === 3 && mstr[0].key === '0001193125-26-488929' && mstr[0].form === '8-K' && /^Strategy Inc: 8-K \(Current report\), items 7\.01 and 8\.01$/.test(mstr[0].title) && mstr[0].published === Date.parse('2026-12-07T13:00:16Z'), 'EDGAR per-CIK (Strategy 8-K): company name, form, items, UTC time', mstr[0]);
  const gl = F.parseEdgarCompany(fx('edgar_company_glnk.xml'));
  ok(gl.length === 8 && gl.some((i) => i.form === '144') && gl.some((i) => /^424B/.test(i.form)), 'EDGAR per-CIK (Grayscale Chainlink Trust): all forms parsed before filtering', gl.map((i) => i.form));
  ok(gl.filter((i) => F.CRYPTO_FORMS.test(i.form)).every((i) => !['144', '4', '3'].includes(i.form)) && gl.filter((i) => F.CRYPTO_FORMS.test(i.form)).length >= 1, 'form allowlist drops Form 144 / 3 / 4 noise and keeps 8-K / 424B / 10-K', gl.map((i) => i.form));
  const fed = F.parseRss(fx('fed_monetary.xml'));
  ok(fed.length === 3 && fed[0].title === 'Federal Reserve issues FOMC statement' && fed[0].published === Date.parse('2026-12-09T19:00:00Z') && fed[0].url.endsWith('monetary20261209a.htm'), 'RSS (Fed): CDATA title/link, pubDate in UTC', fed[0]);
  const pr = F.parseChainlinkPress(fx('chainlink_press.html'));
  const sp = pr.find((x) => /collaboration-with-s-p-global/.test(x.url));
  ok(pr.length === 3 && pr.every((x) => x.url.startsWith('https://chain.link/press-releases/') && x.precision === 'date' && x.published > Date.UTC(2026, 9, 1)) && sp && sp.published === Date.UTC(2026, 11, 9) && /^Chainlink Builds On Collaboration With S&P Global Ratings/.test(sp.title) && pr.some((x) => /\$2\+ Trillion/.test(x.title)), 'Chainlink newsroom cards: title (entities decoded), primary chain.link URL, date-only precision', pr);
  { const pad = fx('chainlink_press.html').replace(/(<a href="\/press-releases\/[^"]+")/, '$1 data-x="' + 'y'.repeat(6000) + '"'); ok(F.parseChainlinkPress(pad).length === 3, 'Chainlink cards still parse when 6 KB of image attributes sit between the link and the title'); }
  const bl = F.parseChainlinkBlog(fx('chainlink_blog.html'));
  ok(bl.length === 3 && bl.every((b) => b.precision === 'seen' && b.published === null && b.url.startsWith('https://chain.link/blog/')), 'Chainlink blog cards: title + URL, no date on the listing (precision "seen")', bl);
  const dt = F.parseDtccLatest(fx('dtcc_press.html'));
  ok(dt.length === 1 && dt[0].url === 'https://www.dtcc.com/press-releases/2026/dtcc-tokenization-service-to-connect-with-solana' && dt[0].title === 'DTCC Tokenization Service to Connect with Solana', 'DTCC "Latest Release" badge: title and URL', dt);
  ok(F.parseDtccDate(fx('dtcc_article.html')) === Date.parse('2026-10-28T04:00:00Z') && F.parseDtccDate('<html></html>') === null, 'DTCC article <meta name="newsDate"> parsed; missing -> null');
  ok(F.parseEdgarCurrent('<feed></feed>').length === 0 && F.parseRss('garbage').length === 0 && F.parseChainlinkPress('<html></html>').length === 0 && F.parseDtccLatest('x').length === 0, 'empty / garbage input parses to nothing, no throw');
  ok(F.decode('S&amp;P &#39;x&#39; &lt;b&gt; <![CDATA[a&b]]>') === "S&P 'x' <b> a&b", 'XML entity and CDATA decoding');

  // ---- crypto relevance + topic tagging
  const rel = (t) => F.isCryptoRelevant(t);
  ok(rel('Fidelity Chainlink Trust: S-1 filed') && rel('iShares Bitcoin Trust: 8-K') && rel('Grayscale Ethereum Staking ETF') && rel('Franklin Templeton Digital Holdings Trust') && !rel('Kalohexis, Inc.: S-1/A filed') && !rel('Judys Acquisition: S-1 filed') && !rel('Northern Funds: 8-A12B filed'), 'crypto filter keeps trusts / Chainlink / bitcoin / ether, drops unrelated S-1 and 8-A12B filers');
  const T = (t, h) => F.tagTopic(t, h);
  ok(T('Fidelity Chainlink Trust: S-1 filed') === 'link' && T('Bitwise Chainlink ETF: 8-K') === 'link' && T('Grayscale LINK ETF launch') === 'link' && T('CCIP v1.6 is live') === 'link' && T('Strategy to sell bitcoin treasury; Chainlink reserve') === 'link', 'topic: LINK (Chainlink, $LINK, LINK, CCIP) wins over everything, including bitcoin in the same title');
  ok(T('Strategy Inc: 8-K (Current report), items 7.01 and 8.01', 'btc') === 'btc' && T('iShares Bitcoin Trust: 424B3') === 'btc' && T('Saylor hints at purchase') === 'btc' && T('Grayscale Bitcoin Trust ETF: 10-K') === 'btc', 'topic: BTC (bitcoin, BTC, Strategy, Saylor) second');
  ok(T('Federal Reserve issues FOMC statement', 'macro') === 'macro' && T('Treasury yields and inflation') === 'macro' && T('Federal Reserve cuts rates; bitcoin rallies') === 'btc', 'topic: macro third (FOMC, inflation, treasury); a bitcoin title is btc even when it mentions the Fed');
  ok(T('DTCC Tokenization Service Goes Live') === 'other' && T('Ethereum ETF filing') === 'other' && T('the link between us') === 'other' && T('Interlink Electronics') === 'other' && T('x', 'link') === 'link', 'topic: other otherwise; lowercase "link" / "Interlink" are not LINK; a source hint is the fallback');

  // ---- dedupe + store (pure)
  const src = (id) => F.SOURCES.find((s) => s.id === id);
  const foundMstr = mstr.map((it) => ({ src: src('edgar-mstr'), it }));
  let a = F.applyFound(null, foundMstr, NOW);
  ok(a.changed && a.added.length === 1 && a.blob.items.length === 1 && a.blob.seen.length === 1, 'applyFound: the one 8-K inside the 7-day window is stored; the two older ones are ignored (no state change for backlog)', a.added.length);
  ok(a.added.length === 1 && a.added.every((i) => i.primary === true && i.topic === 'btc' && i.source === 'SEC EDGAR (Strategy)' && /^https:\/\/www\.sec\.gov\/Archives\//.test(i.url) && /Z$/.test(i.published) && i.first_seen === '2026-12-10T07:30:00Z' && i.precision === 'time'), 'stored item fields: title, source name, primary URL, published (UTC), topic, first_seen, primary', a.added[0]);
  const b = F.applyFound(a.blob, foundMstr, NOW + TICK);
  ok(!b.changed && b.added.length === 0 && b.blob.items.length === 1, 'dedupe: the same items polled again add nothing and change nothing');
  const same = F.applyFound(a.blob, [{ src: src('edgar-s1'), it: { ...mstr[0] } }, { src: src('edgar-ibit'), it: { ...mstr[0] } }], NOW + TICK);
  ok(!same.changed && same.added.length === 0, 'dedupe: one EDGAR accession seen through getcurrent and a per-CIK feed is stored once');
  ok(a.blob.items.length === 1 && a.blob.seen.length === 1, 'applyFound result is stable (same input, same output)');
  { const base = F.applyFound(null, [], NOW).blob; const snap = JSON.stringify(a.blob); F.applyFound(a.blob, [{ src: src('fed-monetary'), it: fed[0] }], NOW + TICK); ok(JSON.stringify(a.blob) === snap && base.items.length === 0, 'applyFound: input blob unchanged after a run that adds an item'); }

  // ---- undated source baseline (Chainlink blog): first look remembers, never stores
  const foundBlog = bl.map((it) => ({ src: src('chainlink-blog'), it }));
  a = F.applyFound(null, foundBlog, NOW);
  ok(a.changed && a.added.length === 0 && a.blob.items.length === 0 && a.blob.seen.length === 3 && a.blob.sources['chainlink-blog'], 'undated source first look: remembered as seen, nothing stored (old posts are never stamped new)');
  const bl2 = [{ key: 'https://chain.link/blog/brand-new', title: 'Introducing Something', url: 'https://chain.link/blog/brand-new', published: null, precision: 'seen' }];
  const c = F.applyFound(a.blob, [...foundBlog, ...bl2.map((it) => ({ src: src('chainlink-blog'), it }))], NOW + 3 * TICK);
  ok(c.added.length === 1 && c.added[0].topic === 'link' && c.added[0].precision === 'seen' && c.added[0].published === c.added[0].first_seen && c.added[0].breaking_ok === true, 'undated source, new post after the baseline: stored with first-seen time, topic link, BREAKING-eligible');

  // ---- BREAKING eligibility
  const bo = (it, t = NOW) => F.breakingOk(it, t);
  ok(bo({ published: NOW - 60 * 60000, precision: 'time' }) && !bo({ published: NOW - 121 * 60000, precision: 'time' }) && bo({ published: NOW - 120 * 60000, precision: 'time' }), 'BREAKING: timed item eligible within 120 min of first sight, not after');
  ok(!bo({ published: NOW + 6 * 60000, precision: 'time' }) && bo({ published: NOW + 4 * 60000, precision: 'time' }), 'BREAKING: a publish time more than 5 min in the future is rejected (clock skew guard)');
  ok(bo({ published: Date.UTC(2026, 11, 10), precision: 'date' }) && !bo({ published: Date.UTC(2026, 11, 9), precision: 'date' }), 'BREAKING: date-only item eligible only when dated today (UTC)');
  a = F.applyFound(null, [{ src: src('fed-monetary'), it: fed[0] }], NOW);
  ok(a.added[0].breaking_ok === false, 'a 12-hour-old FOMC statement is stored but not BREAKING-eligible', a.added[0]);

  // ---- retention
  const old = { id: 'x1', title: 'old', source: 'SEC EDGAR', source_id: 'edgar-s1', url: 'u', published: '2026-12-03T00:00:00Z', precision: 'time', topic: 'btc', first_seen: '2026-12-03T00:10:00Z', primary: true, breaking_ok: false };
  const blobOld = { v: 1, items: [old], seen: ['x1'], sources: {}, day: '2026-12-10', writes: 3 };
  let r = F.applyFound(blobOld, [], NOW); // oldest 7.3 days: past retention (7d) but < 1 day past it -> no lone write
  ok(!r.changed && r.blob.items.length === 1, 'retention: an item just past 7 days does not trigger a write by itself');
  r = F.applyFound(blobOld, [{ src: src('fed-monetary'), it: fed[0] }], NOW); // a write happens anyway -> expired item leaves in the same write
  ok(r.changed && r.blob.items.length === 1 && r.blob.items[0].source_id === 'fed-monetary' && r.blob.seen.includes('x1'), 'retention: expired item is dropped inside a write that happens anyway, and stays in "seen" so it cannot return');
  r = F.applyFound({ ...blobOld, items: [{ ...old, published: '2026-12-02T00:00:00Z' }] }, [], NOW); // 8.3 days old: a full day past retention
  ok(r.changed && r.blob.items.length === 0, 'retention: an item a full day past retention is removed with one lone write');
  r = F.applyFound(null, [{ src: src('fed-monetary'), it: { ...fed[0], published: Date.parse('2026-11-01T00:00:00Z') } }], NOW);
  ok(r.added.length === 0 && r.blob.items.length === 0 && !r.changed, 'an item already older than 7 days is neither stored nor remembered, and causes no write (a source backlog costs nothing)');
  { const many = []; for (let i = 0; i < F.MAX_ITEMS + 25; i++) many.push({ src: src('fed-monetary'), it: { key: 'k' + i, title: 't' + i, url: 'https://x/' + i, published: NOW - i * 60000, precision: 'time' } });
    r = F.applyFound(null, many, NOW); ok(r.blob.items.length === F.MAX_ITEMS && r.blob.items[0].title === 't0', 'item list capped at ' + F.MAX_ITEMS + ', newest kept'); }

  // ---- tick: KV writes (the supervisor's conditions)
  const run = async (kv, world, now, o = {}) => { const m = mockFetch(world); const out = await F.freeWireTick({ WIRE: kv, EDGAR_UA: o.ua }, { fetch: m.f, now, log: quiet, sources: o.sources || allDue, gapMs: o.gap != null ? o.gap : 1 }); return { out, calls: m.calls }; };
  let kv = fakeKV();
  let t1 = await run(kv, {}, NOW);
  ok(t1.out.failed.length === 0 && t1.out.added > 0 && t1.out.wrote === true && kv.puts === 1, 'first tick: several new items, written in ONE batched put', { added: t1.out.added, puts: kv.puts, failed: t1.out.failed });
  const stored = JSON.parse(kv.raw.get(F.KEY));
  ok(stored.items.length === t1.out.added && kv.putLog.every((k) => k === 'freewire:items'), 'one key only (freewire:items) holds every item', kv.putLog);
  const topics = new Set(stored.items.map((i) => i.topic));
  ok(['link', 'btc', 'macro'].every((x) => topics.has(x)), 'first tick stores link, btc and macro items from the saved feeds', [...topics]);
  ok(stored.items.every((i) => i.source && i.url && i.published && i.topic && i.title && i.primary === true), 'every stored item has title, source, URL, published UTC, topic', stored.items.find((i) => !i.source || !i.url));
  ok(!stored.items.some((i) => /Kalohexis|Judys|CYABRA/.test(i.title)), 'non-crypto S-1 filers are not stored');
  ok(stored.items.some((i) => i.title === 'Fidelity Chainlink Trust: S-1 filed' && i.topic === 'link' && i.breaking_ok === false), 'the Fidelity Chainlink S-1 is stored with topic link');
  const putsAfter1 = kv.puts, getsAfter1 = kv.gets;
  let t2 = await run(kv, {}, NOW + TICK);
  ok(t2.out.added === 0 && t2.out.wrote === false && kv.puts === putsAfter1, 'UNCHANGED POLL: every source polled again, zero KV writes', { puts: kv.puts, out: t2.out });
  ok(kv.gets === getsAfter1 + 1, 'an unchanged poll costs exactly one KV read');
  for (let i = 2; i < 12; i++) await run(kv, {}, NOW + i * TICK);
  ok(kv.puts === 1, '12 unchanged ticks in a row: still exactly 1 write in total', kv.puts);
  // one new filing appears -> exactly one more write, batching both new items
  const extra = fx('edgar_company_mstr_8k.xml').replace('<entry>', `<entry>
      <category label="form type" scheme="https://www.sec.gov/" term="8-K" />
      <content type="text/xml"><accession-number>0001193125-26-499999</accession-number><filing-date>2026-12-10</filing-date><filing-href>https://www.sec.gov/Archives/edgar/data/1050446/000119312526499999/0001193125-26-499999-index.htm</filing-href><filing-type>8-K</filing-type><form-name>Current report</form-name><items-desc>items 7.01 and 8.01</items-desc></content>
      <id>urn:tag:sec.gov,2008:accession-number=0001193125-26-499999</id><link href="https://www.sec.gov/Archives/edgar/data/1050446/000119312526499999/0001193125-26-499999-index.htm" rel="alternate" type="text/html" />
      <title>8-K  - Current report</title><updated>2026-12-10T02:25:00-05:00</updated></entry><entry>`);
  const fedNew = fx('fed_monetary.xml').replace('<item>', '<item><title>Federal Reserve announces the January FOMC schedule</title><link><![CDATA[https://www.federalreserve.gov/newsevents/pressreleases/monetary20261210a.htm]]></link><pubDate><![CDATA[Thu, 10 Dec 2026 07:20:00 GMT]]></pubDate></item><item>');
  const both = { over: { [F.SOURCES.find((s) => s.id === 'edgar-mstr').url]: extra, [F.SOURCES.find((s) => s.id === 'fed-monetary').url]: fedNew } };
  const before = kv.puts;
  let t3 = await run(kv, both, NOW + 12 * TICK);
  ok(t3.out.added === 2 && kv.puts === before + 1 && t3.out.wrote, 'two new items from two sources in one tick: ONE batched write', { added: t3.out.added, puts: kv.puts - before });
  const s3 = JSON.parse(kv.raw.get(F.KEY)); const nm = s3.items.find((i) => i.id === '0001193125-26-499999');
  ok(nm && nm.published === '2026-12-10T07:25:00Z' && nm.topic === 'btc' && nm.breaking_ok === true, 'a Strategy 8-K filed 65 minutes before we saw it: -05:00 converted to UTC, topic btc, BREAKING-eligible', nm);
  ok(s3.items.find((i) => /January FOMC schedule/.test(i.title) && i.topic === 'macro' && i.breaking_ok === true), 'a fresh Fed release found 10 min after publication is macro and BREAKING-eligible');
  const before4 = kv.puts; await run(kv, both, NOW + 13 * TICK);
  ok(kv.puts === before4, 'the tick after that, nothing new: zero writes');
  { const kvB = fakeKV(); const tbk = await run(kvB, {}, NOW + 20 * 86400000, { sources: allDue.filter((x) => /^(edgar-mstr|edgar-glnk|fed-monetary|chainlink-pr)$/.test(x.id)) });
    ok(tbk.out.polled.length === 4 && tbk.out.added === 0 && kvB.puts === 0, 'a source whose whole backlog is older than 7 days: polled, nothing stored, zero writes', tbk.out); }
  // failures never write
  const kvF = fakeKV(); const tf = await run(kvF, { fail: ['sec.gov', 'chain.link', 'dtcc.com', 'federalreserve.gov'] }, NOW);
  ok(tf.out.failed.length === allDue.length && kvF.puts === 0 && tf.out.wrote === false, 'every source down (HTTP 503): failures reported, zero writes, no crash', tf.out);
  const kvG = fakeKV(); const tg = await run(kvG, { over: { 'https://chain.link/press-releases': '<html>layout changed</html>' } }, NOW);
  ok(tg.out.failed.some((x) => /^chainlink-pr: parsed 0 items/.test(x)) && tg.out.polled.includes('edgar-mstr') && kvG.puts === 1, 'a changed page layout is reported as a failure; other sources still stored');
  // KV down: no crash, no throw
  const kvBad = { get: async () => { throw new Error('kv down'); }, put: async () => { throw new Error('nope'); } };
  const tb = await F.freeWireTick({ WIRE: kvBad }, { fetch: mockFetch().f, now: NOW, log: quiet, sources: allDue, gapMs: 1 });
  ok(tb.skip === 'KV read failed' && tb.subrequests === 1, 'KV read failure: tick ends after 1 subrequest, no source is fetched');
  const tn = await F.freeWireTick({}, { fetch: mockFetch().f, now: NOW, log: quiet });
  ok(tn.skip === 'KV binding WIRE missing' && tn.subrequests === 0, 'no WIRE binding: quiet no-op');

  // ---- worst-case writes a day: every tick brings a new item -> one write per tick = 288
  { const kvW = fakeKV(); let n = 0; const sec = F.SOURCES.filter((s) => s.id === 'fed-monetary');
    for (let i = 0; i < 288; i++) {
      const now = Date.UTC(2026, 11, 10, 0, 0) + i * TICK;
      const xml = fx('fed_monetary.xml').replace('<item>', `<item><title>Release ${i}</title><link>https://www.federalreserve.gov/r/${i}</link><pubDate>${new Date(now - 60000).toUTCString()}</pubDate></item><item>`);
      const m = mockFetch({ over: { [sec[0].url]: xml } });
      const o = await F.freeWireTick({ WIRE: kvW }, { fetch: m.f, now, log: quiet, sources: sec, gapMs: 1 }); if (o.wrote) n++;
    }
    ok(n === 288 && kvW.puts === 288, 'worst case at a 5-minute cadence (a new item on EVERY tick): 288 writes a day, never more than one per tick', { n, puts: kvW.puts });
    ok(kvW.puts <= 1000 * 0.3, '288 writes is under 30% of the free 1,000 a day (leaves 700 for other writers, e.g. PR #55)'); }

  // ---- subrequests: every tick <= budget, all due at once <= 50
  ok(t1.out.subrequests <= 50 && t1.out.subrequests === t1.calls.length + 2, 'subrequests counted = fetches + 1 KV read + 1 KV write', { n: t1.out.subrequests, fetches: t1.calls.length });
  let worst = 0; const kvS = fakeKV();
  for (let i = 0; i < 12; i++) { const m = mockFetch(); const o = await F.freeWireTick({ WIRE: kvS }, { fetch: m.f, now: NOW + i * TICK, log: quiet, gapMs: 1 }); const n = m.calls.length + 1 + (o.wrote ? 1 : 0); worst = Math.max(worst, n); if (n !== o.subrequests) fails.push('subrequest accounting mismatch'); }
  ok(worst <= 14, 'real cadence over 12 ticks: worst tick makes ' + worst + ' subrequests (fetches + KV), well under the free 50', worst);
  const many = []; for (let i = 0; i < 70; i++) many.push({ id: 's' + i, name: 'x', url: 'https://www.federalreserve.gov/feeds/' + i + '.xml', kind: 'rss', every: 1, offset: 0 });
  const tm = await run(fakeKV(), {}, NOW, { sources: many });
  ok(tm.out.subrequests <= F.MAX_SUBREQ && tm.calls.length <= F.MAX_SUBREQ && tm.out.failed.some((x) => /budget/.test(x)), 'hard budget: 70 sources due -> never more than ' + F.MAX_SUBREQ + ' subrequests, the rest reported as skipped', { n: tm.out.subrequests, calls: tm.calls.length });
  ok(F.MAX_SUBREQ < 50, 'budget (' + F.MAX_SUBREQ + ') leaves headroom under the free plan limit of 50');

  // ---- cadence
  const per = {}; let maxDue = 0;
  for (let i = 0; i < 6; i++) { const d = F.dueSources(Math.floor(NOW / TICK) * TICK + i * TICK); maxDue = Math.max(maxDue, d.length); for (const s of d) per[s.id] = (per[s.id] || 0) + 1; }
  ok(per['edgar-mstr'] === 6 && per['edgar-glnk'] === 6 && per['edgar-clnk'] === 6 && per['edgar-s1'] === 6 && per['fed-monetary'] === 6, 'cadence: Strategy 8-K, Chainlink trusts, new S-1 / 8-A12B and the Fed are polled every 5 minutes', per);
  ok(per['edgar-ibit'] === 3 && per['edgar-etha'] === 3 && per['chainlink-pr'] === 3 && per['chainlink-blog'] === 2 && per['dtcc-pr'] === 2 && per['sec-press'] === 2, 'cadence: other ETF trusts and the Chainlink newsroom every 10 min, Chainlink blog / DTCC / SEC press every 15 min', per);
  ok(F.SOURCES.every((s) => per[s.id] > 0), 'every source is polled within 30 minutes', F.SOURCES.filter((s) => !per[s.id]).map((s) => s.id));
  { let heavy = 0; for (let i = 0; i < 6; i++) { const d = F.dueSources(Math.floor(NOW / TICK) * TICK + i * TICK); heavy = Math.max(heavy, d.filter((s) => /^(chainlink|dtcc)/.test(s.kind)).length); } ok(heavy <= 2, 'at most 2 of the big HTML pages are fetched in any one tick (CPU on the free plan)', heavy); }

  // ---- SEC politeness: declared UA on every call, requests spaced
  const kvU = fakeKV(); const tu = await run(kvU, {}, NOW, { ua: 'Test Agent test@example.org', gap: 150 });
  const secCalls = tu.calls.filter((c) => c.url.includes('browse-edgar'));
  ok(secCalls.length >= 12 && secCalls.every((c) => c.headers['user-agent'] === 'Test Agent test@example.org'), 'EDGAR_UA is sent as the User-Agent on every SEC request', secCalls.length);
  const gaps = secCalls.slice(1).map((c, i) => c.t - secCalls[i].t);
  ok(Math.min(...gaps) >= 140 && secCalls.length / ((secCalls[secCalls.length - 1].t - secCalls[0].t) / 1000) < 10, 'SEC requests are spaced >= 150 ms (under 10 a second)', gaps);
  const td = await run(fakeKV(), {}, NOW);
  ok(td.calls.filter((c) => c.url.includes('sec.gov')).every((c) => c.headers['user-agent'] === F.DEFAULT_UA) && /@/.test(F.DEFAULT_UA), 'default User-Agent carries a contact');
  // DTCC: article fetched only when the release is new
  const kvD = fakeKV(); const d1 = await run(kvD, {}, NOW, { sources: allDue.filter((s) => s.id === 'dtcc-pr') });
  ok(d1.calls.length === 2 && d1.out.added === 0 && JSON.parse(kvD.raw.get(F.KEY)).seen.length === 1, 'DTCC: new release -> list + one article fetch for its date; a release older than 7 days is only remembered');
  const d2 = await run(kvD, {}, NOW + TICK, { sources: allDue.filter((s) => s.id === 'dtcc-pr') });
  ok(d2.calls.length === 1 && kvD.puts === 1, 'DTCC: known release -> list only (no article fetch), no write');

  // ---- wiring
  const wt = fs.readFileSync(path.join(ROOT, 'worker/wrangler.toml'), 'utf8');
  ok(/^crons = \["7 \* \* \* \*", "\*\/5 \* \* \* \*"\]$/m.test(wt) && F.dueSources && W.FREE_WIRE_CRON === '*/5 * * * *', 'wrangler.toml: hourly :07 + one 5-minute cron (2 of the 5 free cron triggers)');
  ok(/\[\[kv_namespaces\]\]\s*\nbinding = "WIRE"\s*\nid = "8858cc7027874daba9cf614521718a90"/.test(wt), 'wrangler.toml: WIRE binding = RPT_WIRE namespace');
  ok(!/^\s*(GH_TOKEN|HEARTBEAT_URL|X_BEARER_TOKEN)\s*=/m.test(wt), 'no secrets in wrangler.toml');
  const evs = []; const ctx = (l) => ({ waitUntil: (p) => l.push(p) });
  const kvE = fakeKV(); const mE = mockFetch(); const g = globalThis.fetch; globalThis.fetch = mE.f; const cl = console.log; console.log = quiet;
  try { const l = []; await W.default.scheduled({ cron: '*/5 * * * *' }, { WIRE: kvE }, ctx(l)); await Promise.all(l); evs.push(l.length); }
  finally { globalThis.fetch = g; console.log = cl; }
  ok(evs[0] === 1 && mE.calls.length > 0 && mE.calls.every((c) => !c.url.includes('api.github.com') && !c.url.includes('github.io')), 'scheduled("*/5"): runs Free Wire only (no GitHub dispatch, no site reads)', mE.calls.map((c) => c.url).slice(0, 3));
  ok((await W.default.fetch(new Request('https://w.example/'))).status === 404 && (await W.default.fetch(new Request('https://w.example/other'))).status === 404 && (await W.default.fetch()).status === 404, 'no manual trigger: any path other than /freewire answers 404');

  // ---- supervisor conditions (16 Dec): validator before every write, public read through the edge cache (~60 s)
  const good = { id: 'x1', title: 'Strategy buys bitcoin', source: 'SEC EDGAR (Strategy)', source_id: 'edgar-mstr', url: 'https://www.sec.gov/Archives/edgar/data/1/x.htm', published: '2026-12-10T06:00:00Z', precision: 'time', topic: 'btc', first_seen: '2026-12-10T07:30:00Z', primary: true, breaking_ok: true };
  ok(F.validateItem(good, NOW).length === 0, 'validator: a well-formed item passes', F.validateItem(good, NOW));
  const badCases = { 'missing title': { ...good, title: ' ' }, 'http url': { ...good, url: 'http://example.com/a' }, 'bad published': { ...good, published: 'yesterday' },
    'future published': { ...good, published: '2026-12-20T00:00:00Z' }, 'unknown topic': { ...good, topic: 'sports' }, 'not primary': { ...good, primary: false }, 'unknown source_id': { ...good, source_id: 'random-blog' }, 'bad precision': { ...good, precision: 'guess' } };
  ok(Object.values(badCases).every((b) => F.validateItem(b, NOW).length > 0), 'validator: missing title, non-https url, bad/future time, unknown topic or source, primary false, bad precision are rejected', Object.fromEntries(Object.entries(badCases).map(([k, b]) => [k, F.validateItem(b, NOW)])));
  { // a stored item that fails validation is dropped before the write; valid new items are kept
    const kvV = fakeKV(); const first = await run(kvV, {}, NOW); const blob = JSON.parse(kvV.raw.get(F.KEY));
    blob.items.push({ ...good, id: 'bad-stored', title: '' }); kvV.raw.set(F.KEY, JSON.stringify(blob));
    const puts0 = kvV.puts; const t = await run(kvV, {}, NOW + TICK); const after = JSON.parse(kvV.raw.get(F.KEY));
    ok(first.out.wrote && kvV.puts === puts0 + 1 && !after.items.some((i) => i.id === 'bad-stored') && after.items.every((i) => F.validateItem(i, NOW + TICK).length === 0), 'validator before write: a stored failing item is rejected and removed with one clean-up write', { puts: kvV.puts - puts0, rejected: t.out.rejected });
    const puts1 = kvV.puts; await run(kvV, {}, NOW + 2 * TICK);
    ok(kvV.puts === puts1, 'after the clean-up, an unchanged poll writes nothing');
    ok(after.items.length > 0 && after.items.every((i) => F.validateItem(i, NOW).length === 0), 'every item written by a normal tick passes the validator', after.items.length);
  }
  { // public read
    const store = new Map();
    const cache = { match: async (k) => { const v = store.get(k.url); return v ? v.clone() : undefined; }, put: async (k, v) => { store.set(k.url, v); } };
    const kvR = fakeKV(); await run(kvR, {}, NOW); const gets0 = kvR.gets;
    const waits = []; const ctx = { waitUntil: (p) => waits.push(p) };
    const r1 = await F.freeWireRead(new Request('https://w.example/freewire'), { WIRE: kvR }, ctx, { cache, now: NOW }); await Promise.all(waits);
    const j1 = await r1.json();
    ok(r1.status === 200 && r1.headers.get('x-freewire-cache') === 'miss' && /public, max-age=60/.test(r1.headers.get('cache-control')) && r1.headers.get('access-control-allow-origin') === 'https://atenra-tech.github.io' && j1.count === j1.items.length && j1.count > 0 && kvR.gets === gets0 + 1, 'GET /freewire: miss reads KV once, returns the items with cache-control public, max-age=60 and CORS', { st: r1.status, cc: r1.headers.get('cache-control'), n: j1.count });
    const r2 = await F.freeWireRead(new Request('https://w.example/freewire?x=1'), { WIRE: kvR }, ctx, { cache, now: NOW + 1000 });
    ok(r2.status === 200 && r2.headers.get('x-freewire-cache') === 'hit' && kvR.gets === gets0 + 1 && (await r2.json()).count === j1.count, 'GET /freewire again (even with a query string): served from the edge cache, no KV read');
    const b = JSON.parse(kvR.raw.get(F.KEY)); b.items.push({ ...good, id: 'bad-public', url: 'ftp://x' }); kvR.raw.set(F.KEY, JSON.stringify(b));
    const r3 = await F.freeWireRead(new Request('https://w.example/freewire'), { WIRE: kvR }, ctx, { cache: null, now: NOW });
    ok(!(await r3.json()).items.some((i) => i.id === 'bad-public'), 'public read never serves an item that fails the validator');
    const h = await W.default.fetch(new Request('https://w.example/freewire', { method: 'POST' }), { WIRE: kvR }, ctx);
    ok(h.status === 405, 'POST /freewire: 405, reads only');
    const r4 = await W.default.fetch(new Request('https://w.example/freewire/'), { WIRE: kvR }, ctx);
    ok(r4.status === 200, 'worker fetch: /freewire/ routes to the public read');
    ok(F.PUBLIC_TTL_S === 60, 'edge cache TTL is 60 s');
  }
  // ---- Post tab read route (GET /desk, KV key desk:refills), 16 Dec: route + test only; window.RP_DESK_KV stays empty until the supervisor OKs it
  {
    const store = new Map();
    const cache = { match: async (k) => { const v = store.get(k.url); return v ? v.clone() : undefined; }, put: async (k, v) => { store.set(k.url, v); } };
    const waits = []; const ctx = { waitUntil: (q) => waits.push(q) };
    const kvK = fakeKV(); const refill = JSON.parse(fs.readFileSync(path.join(ROOT, 'desk/cards.json'), 'utf8'));
    kvK.raw.set(F.DESK_KEY, JSON.stringify({ refills: refill.refills }));
    const d1 = await F.deskRead(new Request('https://w.example/desk'), { WIRE: kvK }, ctx, { cache }); await Promise.all(waits);
    ok((await W.default.fetch(new Request('https://w.example/desk/'), { WIRE: kvK }, ctx)).status === 200, 'worker fetch: /desk/ routes to the Post tab read');
    const j1 = await d1.json();
    ok(F.DESK_KEY === 'desk:refills' && d1.status === 200 && Array.isArray(j1.refills) && j1.refills.length === refill.refills.length && j1.refills.every((x) => x && x.stories), 'GET /desk: serves KV desk:refills as {refills:[...]} in the shape the Post tab reads', { st: d1.status, n: j1.refills && j1.refills.length });
    ok(/max-age=60/.test(d1.headers.get('cache-control')) && d1.headers.get('access-control-allow-origin') === 'https://atenra-tech.github.io', 'GET /desk: Cache-Control max-age=60 and CORS for https://atenra-tech.github.io', d1.headers.get('cache-control'));
    const g0 = kvK.gets; const d2 = await F.deskRead(new Request('https://w.example/desk/?v=2'), { WIRE: kvK }, ctx, { cache });
    ok(d2.status === 200 && d2.headers.get('x-freewire-cache') === 'hit' && kvK.gets === g0, 'GET /desk again: served from the edge cache, no KV read');
    ok(kvK.puts === 0, 'GET /desk never writes KV');
    const kvS = fakeKV(); kvS.raw.set(F.DESK_KEY, JSON.stringify(refill.refills[0]));
    const d3 = await F.deskRead(new Request('https://w.example/desk'), { WIRE: kvS }, ctx, { cache: null });
    ok(d3.status === 200 && (await d3.json()).stories, 'GET /desk: a single stored refill is served as is');
    const d4 = await F.deskRead(new Request('https://w.example/desk'), { WIRE: fakeKV() }, ctx, { cache: null });
    ok(d4.status === 404 && (await d4.json()).refills.length === 0, 'GET /desk: key missing -> 404 {refills:[]}, so the Post tab falls back to desk/cards.json');
    const kvB = fakeKV(); kvB.raw.set(F.DESK_KEY, JSON.stringify({ items: [] }));
    ok((await F.deskRead(new Request('https://w.example/desk'), { WIRE: kvB }, ctx, { cache: null })).status === 404, 'GET /desk: a value that is not a refill set -> 404');
    ok((await W.default.fetch(new Request('https://w.example/desk', { method: 'POST' }), { WIRE: kvK }, ctx)).status === 405, 'POST /desk: 405, reads only');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ok(!idx.split('\n').some((l) => !/^\s*\/\//.test(l) && /window\.RP_DESK_KV\s*=/.test(l)) && /String\(window\.RP_DESK_KV\s*\|\|\s*''\)/.test(idx), 'index.html: window.RP_DESK_KV stays empty (live KV read off until the supervisor OKs it)');
  }
  ok(!/github_pat_|ghp_|Bearer [A-Za-z0-9]/.test(fs.readFileSync(path.join(ROOT, 'worker/src/freewire.js'), 'utf8')), 'no token in freewire.js');
  const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'worker/package.json'), 'utf8')); ok(!pj.dependencies, 'worker still has no npm dependencies');

  if (fails.length) { console.log('FAILS: ' + fails.length); process.exit(1); } console.log('FAILS: 0');
})().catch((e) => { console.log('FAIL crashed :: ' + e.stack); process.exit(1); });
