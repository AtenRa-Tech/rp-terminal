// RP Free Wire (supervisor ruling 10 Dec: free official-source lane first; the paid X token, PR #55, stays optional).
// Every 5 minutes (cron "*/5 * * * *", Workers Free) the Worker polls PRIMARY sources only and stores NEW items in KV (binding WIRE = namespace RPT_WIRE):
//   SEC EDGAR (atom): getcurrent S-1* and 8-A12B (filtered for crypto relevance) + per-CIK feeds (Strategy 8-Ks, Chainlink / bitcoin / ether spot ETF trusts)
//   Chainlink newsroom (chain.link/press-releases) and Chainlink blog (chain.link/blog), DTCC press releases (latest release + its article date),
//   Federal Reserve monetary-policy press releases (RSS), SEC press releases (RSS, crypto-relevant only).
// Dropped, not reachable: Swift (swift.com answers 403 "site off-line" to automated clients, no RSS), DTCC press-release RSS (not offered; only "important notices").
// Stored per item: id, title, source (name), source_id, url (primary), published (UTC ISO), precision ("time" | "date" | "seen"), topic (link > btc > macro > other),
//   first_seen, primary (always true here), breaking_ok (see breakingOk), form (EDGAR only).
// KV discipline (free plan: 1,000 writes/day, 100,000 reads/day): ONE key ("freewire:items"), ONE read per tick, ONE write only when the stored set
// changes (new item, expired item removed, or an undated source seen for the first time). An unchanged poll writes nothing. Worst case: 288 writes/day (one per tick).
// Subrequests per invocation (free plan 50): every fetch and KV call goes through one counter with a hard budget of MAX_SUBREQ (40).
// Supervisor conditions: (1) RPT_WIRE is written only when the stored item (card) set changes; (2) the public read GET /freewire goes through the
// edge cache (caches.default) for PUBLIC_TTL_S = 60 s, so public traffic costs at most about one KV read a minute per location; (3) every item is
// validated (validateItem) before every write and failing items are rejected (never stored), and the public read serves only items that pass.

export const KEY = "freewire:items";
export const MAX_SUBREQ = 40;
export const RETAIN_DAYS = 7;
export const MAX_ITEMS = 400;
export const MAX_SEEN = 1500;
export const BREAKING_TIME_MIN = 120;
export const EDGAR_GAP_MS = 150; // SEC allows 10 requests a second; this keeps one tick under ~7
export const TICK_MS = 300000;
export const DEFAULT_UA = "RP Terminal rpx@rpterminal.example";

const EDGAR = "https://www.sec.gov/cgi-bin/browse-edgar?action=";
const cur = (type) => `${EDGAR}getcurrent&type=${encodeURIComponent(type)}&count=100&output=atom`;
const cik = (n, type) => `${EDGAR}getcompany&CIK=${String(n).padStart(10, "0")}${type ? `&type=${type}` : ""}&count=10&output=atom`;
export const CRYPTO_FORMS = /^(8-K|S-1|424B|8-A12B|10-K|19B-4)/i;

// every: run when floor(now / 5 min) % every === offset (spreads load; "every 1" = each tick)
export const SOURCES = [
  { id: "edgar-s1", name: "SEC EDGAR", url: cur("S-1"), kind: "edgar-current", every: 1, offset: 0, group: "sec", filter: true },
  { id: "edgar-8a12b", name: "SEC EDGAR", url: cur("8-A12B"), kind: "edgar-current", every: 1, offset: 0, group: "sec", filter: true },
  { id: "edgar-mstr", name: "SEC EDGAR (Strategy)", url: cik(1050446, "8-K"), kind: "edgar-company", every: 1, offset: 0, group: "sec", hint: "btc" },
  { id: "edgar-glnk", name: "SEC EDGAR (Grayscale Chainlink Trust)", url: cik(1852025), kind: "edgar-company", every: 1, offset: 0, group: "sec", hint: "link", forms: true },
  { id: "edgar-clnk", name: "SEC EDGAR (Bitwise Chainlink ETF)", url: cik(2082889), kind: "edgar-company", every: 1, offset: 0, group: "sec", hint: "link", forms: true },
  { id: "edgar-ibit", name: "SEC EDGAR (iShares Bitcoin Trust)", url: cik(1980994), kind: "edgar-company", every: 2, offset: 0, group: "sec", hint: "btc", forms: true },
  { id: "edgar-fbtc", name: "SEC EDGAR (Fidelity Wise Origin Bitcoin Fund)", url: cik(1852317), kind: "edgar-company", every: 2, offset: 0, group: "sec", hint: "btc", forms: true },
  { id: "edgar-gbtc", name: "SEC EDGAR (Grayscale Bitcoin Trust)", url: cik(1588489), kind: "edgar-company", every: 2, offset: 0, group: "sec", hint: "btc", forms: true },
  { id: "edgar-bitb", name: "SEC EDGAR (Bitwise Bitcoin ETF)", url: cik(1763415), kind: "edgar-company", every: 2, offset: 1, group: "sec", hint: "btc", forms: true },
  { id: "edgar-arkb", name: "SEC EDGAR (Ark 21Shares Bitcoin ETF)", url: cik(1869699), kind: "edgar-company", every: 2, offset: 1, group: "sec", hint: "btc", forms: true },
  { id: "edgar-hodl", name: "SEC EDGAR (VanEck Bitcoin ETF)", url: cik(1838028), kind: "edgar-company", every: 2, offset: 1, group: "sec", hint: "btc", forms: true },
  { id: "edgar-etha", name: "SEC EDGAR (iShares Ethereum Trust)", url: cik(2000638), kind: "edgar-company", every: 2, offset: 1, group: "sec", forms: true },
  { id: "chainlink-pr", name: "Chainlink Newsroom", url: "https://chain.link/press-releases", kind: "chainlink-pr", max: 240000, every: 2, offset: 0, hint: "link" },
  { id: "chainlink-blog", name: "Chainlink Blog", url: "https://chain.link/blog", kind: "chainlink-blog", max: 260000, every: 3, offset: 1, hint: "link" },
  { id: "dtcc-pr", name: "DTCC Press Releases", url: "https://www.dtcc.com/press-releases", kind: "dtcc-pr", max: 60000, every: 3, offset: 2 },
  { id: "fed-monetary", name: "Federal Reserve", url: "https://www.federalreserve.gov/feeds/press_monetary.xml", kind: "rss", every: 1, offset: 0, hint: "macro" },
  { id: "sec-press", name: "SEC Press Releases", url: "https://www.sec.gov/news/pressreleases.rss", kind: "rss", every: 3, offset: 0, group: "sec", filter: true },
];

// ---------- text helpers ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decode(s) {
  return String(s == null ? "" : s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch (x) { return m; } }
      return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
    });
}
const clean = (s) => decode(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
function tag(x, name) { // first <name ...>text</name> (no nesting expected)
  const a = x.indexOf(`<${name}`); if (a < 0) return "";
  const b = x.indexOf(">", a); if (b < 0) return "";
  const c = x.indexOf(`</${name}>`, b); if (c < 0) return "";
  return x.slice(b + 1, c);
}
function attr(x, name) { const m = new RegExp(`${name}="([^"]*)"`).exec(x); return m ? decode(m[1]) : ""; }
function blocks(x, name) { // every <name ...>...</name>
  const out = []; let i = 0;
  for (;;) {
    const a = x.indexOf(`<${name}>`, i), a2 = x.indexOf(`<${name} `, i);
    const s = a < 0 ? a2 : a2 < 0 ? a : Math.min(a, a2);
    if (s < 0) break;
    const e = x.indexOf(`</${name}>`, s); if (e < 0) break;
    out.push(x.slice(s, e + name.length + 3)); i = e + name.length + 3;
  }
  return out;
}
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString().replace(".000Z", "Z") : null);
export function normUrl(u) { return String(u || "").trim().replace(/#.*$/, "").replace(/\/+$/, ""); }
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseDateOnly(s) { // "Dec 9, 2026" -> 2026-12-09T00:00:00Z
  const m = /([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})/.exec(s || ""); if (!m || MON[m[1].toLowerCase()] == null) return null;
  return Date.UTC(+m[3], MON[m[1].toLowerCase()], +m[2]);
}

// ---------- parsers: each returns [{ key, title, url, published (ms | null), precision, form? }] ----------
export function parseEdgarCurrent(xml) {
  const out = [];
  for (const e of blocks(xml, "entry")) {
    const t = clean(tag(e, "title")); // "S-1/A - Company, Inc. (0002135148) (Filer)"
    const m = /^(\S+)\s+-\s+(.*?)\s+\((\d{6,10})\)\s+\((?:Filer|Subject|Filed by|Issuer)[^)]*\)\s*$/.exec(t);
    const form = m ? m[1] : attr(e, "term"), company = m ? m[2] : t;
    const acc = (/accession-number=([0-9-]+)/.exec(e) || [])[1];
    const link = decode((/<link[^>]*href="([^"]+)"/.exec(e) || [])[1] || "");
    const pub = Date.parse(clean(tag(e, "updated")));
    if (!acc || !link || !Number.isFinite(pub)) continue;
    out.push({ key: acc, title: `${company}: ${form} filed`, url: link, published: pub, precision: "time", form, company });
  }
  return out;
}
export function parseEdgarCompany(xml) {
  const name = clean(tag(xml, "conformed-name"));
  const out = [];
  for (const e of blocks(xml, "entry")) {
    const c = tag(e, "content");
    const acc = clean(tag(c, "accession-number")), form = clean(tag(c, "filing-type")) || attr(e, "term");
    const href = clean(tag(c, "filing-href")) || decode((/<link[^>]*href="([^"]+)"/.exec(e) || [])[1] || "");
    const pub = Date.parse(clean(tag(e, "updated")));
    if (!acc || !href || !Number.isFinite(pub)) continue;
    const items = clean(tag(c, "items-desc")), fname = clean(tag(c, "form-name"));
    out.push({ key: acc, title: `${name || "SEC filer"}: ${form}${fname ? ` (${fname})` : ""}${items ? `, ${items}` : ""}`, url: href, published: pub, precision: "time", form, company: name });
  }
  return out;
}
export function parseRss(xml) {
  const out = [];
  for (const it of blocks(xml, "item")) {
    const title = clean(tag(it, "title")), url = normUrl(clean(tag(it, "link")));
    const pub = Date.parse(clean(tag(it, "pubDate")));
    if (!title || !url) continue;
    out.push({ key: url, title, url, published: Number.isFinite(pub) ? pub : null, precision: Number.isFinite(pub) ? "time" : "seen" });
  }
  return out;
}
// Webflow cards on chain.link: <a href="/press-releases/slug"> ... <h3 ...>Title</h3> ... <div>Dec 9, 2026</div>
function webflowCards(html, base, prefix, wantDate) {
  const out = [], seen = new Set(); let i = 0; const needle = `href="${prefix}`;
  for (;;) {
    const a = html.indexOf(needle, i); if (a < 0) break;
    i = a + needle.length;
    const q = html.indexOf('"', i); if (q < 0) break;
    const slug = html.slice(i, q); if (!slug || slug.includes("/") || seen.has(slug)) continue;
    const seg = html.slice(q, q + 9000), end = seg.indexOf("</a>");
    const body = end > 0 ? seg.slice(0, end) : seg;
    const h = tag(body, "h3"); if (!h) continue;
    const title = clean(h); if (!title) continue;
    seen.add(slug);
    let published = null, precision = "seen";
    if (wantDate) { const d = />\s*([A-Z][a-z]{2} \d{1,2}, \d{4})\s*</.exec(body); if (d) { published = parseDateOnly(d[1]); if (published != null) precision = "date"; } }
    const url = `${base}${prefix}${slug}`;
    out.push({ key: url, title, url, published, precision });
  }
  return out;
}
export const parseChainlinkPress = (html) => webflowCards(html, "https://chain.link", "/press-releases/", true);
export const parseChainlinkBlog = (html) => webflowCards(html, "https://chain.link", "/blog/", false);
// dtcc.com/press-releases: the server-rendered page carries only the "Latest Release" badge; its date is on the article page (<meta name="newsDate">)
export function parseDtccLatest(html) {
  const a = html.indexOf('subpage-masthead__badge"'); if (a < 0) return [];
  const seg = html.slice(a, a + 1500);
  const href = attr(seg, "href"), title = clean((/badge-headline">([^<]*)</.exec(seg) || [])[1] || attr(seg, "title"));
  if (!href || !title || !/^https:\/\/www\.dtcc\.com\/press-releases\//.test(href)) return [];
  return [{ key: normUrl(href), title, url: normUrl(href), published: null, precision: "seen", needsDate: true }];
}
export function parseDtccDate(html) {
  const m = /<meta name="newsDate" content="([^"]+)"/.exec(html); const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) ? t : null;
}

// ---------- relevance and topic ----------
export const CRYPTO_RE = /chainlink|bitcoin|\bbtc\b|ethereum|\bether\b|\beth\b|crypto|digital asset|digital holdings|blockchain|token|solana|\bxrp\b|dogecoin|litecoin|stablecoin|staking|grayscale|bitwise|21shares|coinshares|canary|wise origin|hashdex|osprey|galaxy digital|strategy inc|microstrategy|\bdefi\b|\bccip\b/i;
export const isCryptoRelevant = (text) => CRYPTO_RE.test(text || "");
// priority: LINK, then BTC, then macro, then other. `hint` is the source's own topic and is used only when the text says nothing more specific.
export function tagTopic(title, hint) {
  const t = String(title || "");
  if (/chainlink/i.test(t) || /\$LINK\b|\bLINK\b|\bCCIP\b/.test(t)) return "link"; // "LINK" only in capitals, never "link" or "Interlink"
  if (/bitcoin|\bBTC\b|strategy inc|microstrategy|saylor|\bIBIT\b|wise origin bitcoin/i.test(t)) return "btc";
  if (/\bFOMC\b|federal reserve|federal open market|interest rate|inflation|\bCPI\b|treasury|monetary policy|powell/i.test(t)) return hint === "link" || hint === "btc" ? hint : "macro";
  if (hint === "link" || hint === "btc" || hint === "macro") return hint;
  return "other";
}
// BREAKING eligibility: only items read straight from a primary source (all of them here, primary: true) and only while fresh:
// "time" precision published <= 120 min before we first saw it; "date" precision (date only, no clock) only when dated today (UTC); "seen" (undated source)
// = first seen by us now. Items stored on a source's baseline pass (undated sources' first look) never qualify.
export function breakingOk(it, firstSeen) {
  if (it.precision === "seen") return true;
  if (it.published == null || it.published > firstSeen + 5 * 60000) return false;
  return it.precision === "time" ? firstSeen - it.published <= BREAKING_TIME_MIN * 60000 : it.published >= Date.UTC(new Date(firstSeen).getUTCFullYear(), new Date(firstSeen).getUTCMonth(), new Date(firstSeen).getUTCDate());
}

// ---------- store ----------
export function emptyBlob() { return { v: 1, items: [], seen: [], sources: {}, day: "", writes: 0 }; }
const day = (t) => new Date(t).toISOString().slice(0, 10);
// pure: found = [{ src, it }] -> { blob, changed, added: [items] }. Never mutates the input blob.
export function applyFound(blob0, found, now) {
  const b0 = blob0 && blob0.v === 1 ? blob0 : emptyBlob();
  const blob = { ...b0, items: b0.items.slice(), seen: b0.seen.slice(), sources: { ...b0.sources } }; // items are never mutated, so a shallow copy is enough
  const have = new Set([...blob.seen, ...blob.items.map((i) => i.id)]);
  const cutoff = now - RETAIN_DAYS * 86400000;
  const added = []; let changed = false;
  const baselined = new Set(Object.keys(blob.sources));
  const idOf = (src, it) => `${src.id.startsWith("edgar") || src.id === "sec-press" ? "" : src.id + ":"}${it.key}`;
  const bySrc = {}; for (const f of found) (bySrc[f.src.id] = bySrc[f.src.id] || []).push(f);
  for (const sid of Object.keys(bySrc)) {
    // baseline pass: the first look at a source whose items carry no date (Chainlink blog list, DTCC when its article date could not be read):
    // everything on the page is remembered as seen, nothing is stored, so old posts are never stamped "new"
    const baseline = !baselined.has(sid) && bySrc[sid].some((f) => f.it.published == null && !have.has(idOf(f.src, f.it)));
    if (baseline) { blob.sources[sid] = iso(now); changed = true; }
    for (const { src, it } of bySrc[sid]) {
      const id = idOf(src, it);
      if (have.has(id)) continue;
      have.add(id);
      const undatedBaseline = baseline && it.published == null;
      const old = it.published != null && it.published < cutoff;
      // older than the retention window: never stored and never remembered (it would be rejected again for free), so a source's backlog costs no write;
      // except a DTCC release, whose date costs an article fetch to learn, which is remembered once so it is not fetched on every poll
      if (old && !it.needsDate) continue;
      if (undatedBaseline || old) { blob.seen.push(id); changed = true; continue; }
      const published = it.published != null ? it.published : now;
      const item = { id, title: it.title, source: src.name, source_id: src.id, url: it.url, published: iso(published), precision: it.precision,
        topic: tagTopic(`${it.title} ${it.company || ""}`, src.hint), first_seen: iso(now), primary: true, breaking_ok: breakingOk({ ...it, published }, now) };
      if (it.form) item.form = it.form;
      blob.items.push(item); blob.seen.push(id); added.push(item); changed = true;
    }
  }
  // expired items leave the set only on a write we make anyway, or alone when the oldest is a day past retention (at most one such write a day)
  const expired = blob.items.filter((i) => Date.parse(i.published) < cutoff);
  const lazy = blob.items.some((i) => Date.parse(i.published) < cutoff - 86400000);
  if (expired.length && (changed || lazy)) { blob.items = blob.items.filter((i) => Date.parse(i.published) >= cutoff); changed = true; }
  if (blob.items.length > MAX_ITEMS) { blob.items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published)); blob.items = blob.items.slice(0, MAX_ITEMS); }
  if (blob.seen.length > MAX_SEEN) blob.seen = blob.seen.slice(-MAX_SEEN);
  if (changed) { const d = day(now); blob.writes = blob.day === d ? blob.writes + 1 : 1; blob.day = d; blob.items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published)); }
  return { blob, changed, added };
}

// ---------- validator (runs before every write) ----------
export const TOPICS = ["link", "btc", "macro", "other"];
export const PRECISIONS = ["time", "date", "seen"];
const str = (x) => typeof x === "string" && x.trim().length > 0;
// One stored item ("card"). Returns a list of problems; empty = valid.
export function validateItem(it, now = Date.now()) {
  const e = [];
  if (!it || typeof it !== "object") return ["not an object"];
  if (!str(it.id)) e.push("missing id");
  if (!str(it.title)) e.push("missing title");
  else if (it.title.length > 500) e.push("title over 500 characters");
  if (!str(it.source)) e.push("missing source");
  if (!str(it.source_id) || !SOURCES.some((s) => s.id === it.source_id)) e.push("unknown source_id");
  if (!str(it.url) || !/^https:\/\/[^\s/]+/.test(it.url)) e.push("url is not an https link");
  const p = Date.parse(it.published);
  if (!Number.isFinite(p)) e.push("published is not a UTC time");
  else if (p > now + 86400000) e.push("published more than a day in the future");
  if (!Number.isFinite(Date.parse(it.first_seen))) e.push("first_seen is not a UTC time");
  if (!TOPICS.includes(it.topic)) e.push("topic not one of link/btc/macro/other");
  if (!PRECISIONS.includes(it.precision)) e.push("precision not one of time/date/seen");
  if (it.primary !== true) e.push("primary is not true");
  if (typeof it.breaking_ok !== "boolean") e.push("breaking_ok is not true or false");
  return e;
}
// Splits items into kept and rejected ([{ id, errors }]). Pure.
export function validateItems(items, now = Date.now()) {
  const kept = [], rejected = [];
  for (const it of Array.isArray(items) ? items : []) { const errors = validateItem(it, now); if (errors.length) rejected.push({ id: it && it.id, errors }); else kept.push(it); }
  return { kept, rejected };
}
const idKey = (items) => JSON.stringify((items || []).map((i) => i && i.id).slice().sort());

// ---------- tick ----------
export function dueSources(now, sources = SOURCES) {
  const slot = Math.floor(now / TICK_MS);
  return sources.filter((s) => slot % s.every === s.offset % s.every);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function freeWireTick(env, deps = {}) {
  const fetchFn = deps.fetch || fetch, now = deps.now != null ? deps.now : Date.now(), log = deps.log || ((...a) => console.log(...a));
  const gap = deps.gapMs != null ? deps.gapMs : EDGAR_GAP_MS;
  const out = { at: iso(now), subrequests: 0, polled: [], failed: [], added: 0, wrote: false };
  if (!env || !env.WIRE) { out.skip = "KV binding WIRE missing"; log(JSON.stringify(out)); return out; }
  const kv = env.WIRE, ua = env.EDGAR_UA || DEFAULT_UA;
  const spend = () => { if (out.subrequests >= MAX_SUBREQ) throw new Error("subrequest budget reached"); out.subrequests++; };
  const get = async (url, max) => {
    spend();
    const r = await fetchFn(url, { headers: { "user-agent": ua, accept: "application/atom+xml, application/rss+xml, application/xml, text/html;q=0.8, */*;q=0.5" }, signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (!max || !r.body || !r.body.getReader) return r.text();
    // big HTML pages: read only the first `max` bytes (the newest cards come first), then cancel; saves CPU on the free plan's 10 ms
    const rd = r.body.getReader(), dec = new TextDecoder(); let txt = "", n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; txt += dec.decode(value, { stream: true }); if (n >= max) { try { await rd.cancel(); } catch (e) { /* ignore */ } break; } }
    return txt + dec.decode();
  };
  let blob0;
  try { spend(); blob0 = await kv.get(KEY, "json"); } catch (e) { out.skip = "KV read failed"; log(JSON.stringify(out)); return out; }
  const due = dueSources(now, deps.sources || SOURCES);
  const found = [];
  const run = async (s) => {
    try {
      const body = await get(s.url, s.max);
      let items = s.kind === "edgar-current" ? parseEdgarCurrent(body) : s.kind === "edgar-company" ? parseEdgarCompany(body) : s.kind === "rss" ? parseRss(body)
        : s.kind === "chainlink-pr" ? parseChainlinkPress(body) : s.kind === "chainlink-blog" ? parseChainlinkBlog(body) : s.kind === "dtcc-pr" ? parseDtccLatest(body) : [];
      if (!items.length && /^(chainlink|dtcc)/.test(s.kind)) throw new Error("parsed 0 items (page layout changed?)");
      if (s.filter) items = items.filter((i) => isCryptoRelevant(`${i.title} ${i.company || ""}`));
      if (s.forms) items = items.filter((i) => CRYPTO_FORMS.test(i.form || ""));
      if (s.kind === "dtcc-pr") for (const i of items) { // date only when the release is new (one article fetch)
        const known = blob0 && blob0.v === 1 && (blob0.seen.includes(`${s.id}:${i.key}`) || blob0.items.some((x) => x.id === `${s.id}:${i.key}`));
        if (!known) { try { i.published = parseDtccDate(await get(i.url, 40000)); if (i.published != null) i.precision = "time"; } catch (e) { /* keep seen-time */ } }
      }
      for (const it of items) found.push({ src: s, it });
      out.polled.push(s.id);
    } catch (e) { out.failed.push(`${s.id}: ${String((e && e.message) || e).slice(0, 80)}`); }
  };
  const sec = due.filter((s) => s.group === "sec"), other = due.filter((s) => s.group !== "sec");
  await Promise.all([
    (async () => { for (let i = 0; i < sec.length; i++) { if (i) await sleep(gap); await run(sec[i]); } })(),
    ...other.map(run),
  ]);
  const { blob, changed, added } = applyFound(blob0, found, now);
  // validator before every write: failing items are rejected (dropped from the set; their ids stay in seen, so they are not retried)
  const { kept, rejected } = validateItems(blob.items, now);
  if (rejected.length) { blob.items = kept; out.rejected = rejected.slice(0, 10); }
  const stored = blob0 && blob0.v === 1 && Array.isArray(blob0.items) ? blob0.items : [];
  const storedOk = validateItems(stored, now).kept;
  out.added = added.filter((i) => kept.includes(i)).length;
  // write only when something in the stored blob changes: a new item, an expired item removed, a stored item that fails validation removed, or
  // one-time bookkeeping (undated-source baseline, a remembered old DTCC release). An unchanged poll writes nothing.
  const itemsChanged = idKey(kept) !== idKey(storedOk) || storedOk.length !== stored.length;
  if (changed || storedOk.length !== stored.length) {
    try { spend(); await kv.put(KEY, JSON.stringify(blob)); out.wrote = true; } catch (e) { out.failed.push(`kv put: ${String((e && e.message) || e).slice(0, 80)}`); }
  }
  out.items = (blob.items || []).length; out.sample = added.slice(0, 3).map((i) => `${i.topic} ${i.title}`.slice(0, 100));
  log(JSON.stringify(out));
  return out;
}

// ---------- public read (GET /freewire), through the edge cache for ~60 s ----------
export const PUBLIC_PATH = "/freewire";
export const PUBLIC_TTL_S = 60;
export const PUBLIC_ORIGIN = "https://atenra-tech.github.io";
const PUBLIC_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": `public, max-age=${PUBLIC_TTL_S}, s-maxage=${PUBLIC_TTL_S}`,
  "access-control-allow-origin": PUBLIC_ORIGIN, // the Post tab on GitHub Pages (PR #60) reads cross-origin
  vary: "Origin",
  "x-content-type-options": "nosniff",
};
const unavailable = () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export async function freeWireRead(request, env, ctx, deps = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const cache = deps.cache !== undefined ? deps.cache : (typeof caches !== "undefined" ? caches.default : null);
  const u = new URL(request.url); u.pathname = PUBLIC_PATH; u.search = ""; // one cache entry per host; query strings cannot bust the cache
  const key = new Request(u.toString(), { method: "GET" });
  if (cache) {
    const hit = await cache.match(key);
    if (hit) { const h = new Headers(hit.headers); h.set("x-freewire-cache", "hit"); return new Response(request.method === "HEAD" ? null : hit.body, { status: hit.status, headers: h }); }
  }
  if (!env || !env.WIRE) return unavailable();
  let blob = null;
  try { blob = await env.WIRE.get(KEY, "json"); } catch (e) { return unavailable(); }
  const now = deps.now != null ? deps.now : Date.now();
  const items = validateItems(blob && blob.v === 1 ? blob.items : [], now).kept;
  const body = JSON.stringify({ v: 1, generated_at: iso(now), count: items.length, items });
  if (cache) { const put = cache.put(key, new Response(body, { status: 200, headers: PUBLIC_HEADERS })); if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put; }
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers: { ...PUBLIC_HEADERS, "x-freewire-cache": "miss" } });
}

// ---------- Post tab read (GET /desk): the RPT_WIRE refill set for window.RP_DESK_KV (#60), same edge cache, ~60 s ----------
// Serves the KV value at DESK_KEY as stored: {refills:[...]} or a single refill ({stories:{...}}). Read only; nothing in this Worker writes that key.
// Missing or shapeless value -> 404 {"refills":[]}, so the Post tab falls back to desk/cards.json. RP_DESK_KV stays empty until the supervisor OKs switching it on.
export const DESK_PATH = "/desk";
export const DESK_KEY = "desk:refills";
const isRefill = (x) => x && typeof x === "object" && x.stories && typeof x.stories === "object";
export function deskShapeOk(j) {
  if (Array.isArray(j && j.refills)) return j.refills.length > 0 && j.refills.every(isRefill);
  return !!isRefill(j);
}
export async function deskRead(request, env, ctx, deps = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const cache = deps.cache !== undefined ? deps.cache : (typeof caches !== "undefined" ? caches.default : null);
  const u = new URL(request.url); u.pathname = DESK_PATH; u.search = "";
  const key = new Request(u.toString(), { method: "GET" });
  if (cache) {
    const hit = await cache.match(key);
    if (hit) { const h = new Headers(hit.headers); h.set("x-freewire-cache", "hit"); return new Response(request.method === "HEAD" ? null : hit.body, { status: hit.status, headers: h }); }
  }
  if (!env || !env.WIRE) return unavailable();
  let j = null;
  try { j = await env.WIRE.get(DESK_KEY, "json"); } catch (e) { return unavailable(); }
  const okShape = deskShapeOk(j);
  const status = okShape ? 200 : 404;
  const body = JSON.stringify(okShape ? j : { refills: [] });
  const headers = PUBLIC_HEADERS;
  if (cache) { const put = cache.put(key, new Response(body, { status, headers })); if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put; }
  return new Response(request.method === "HEAD" ? null : body, { status, headers: { ...headers, "x-freewire-cache": "miss" } });
}
