#!/usr/bin/env python3
"""Refresh data/macro.json for RP Terminal (stdlib only, no API keys).

Sources
  FRED public CSV  https://fred.stlouisfed.org/graph/fredgraph.csv?id=SERIES
  Fed H.10 pages   https://www.federalreserve.gov/releases/h10/hist/dat00_{eu,ja,ch}.htm  (fallback for DEXUSEU / DEXJPUS / DEXCHUS only, see h10_fx)
  ECB Data Portal  euro area M2 (BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E)
  Bank of Japan    stat-search API, MD02 / MAM1NAM2M2MO (M2 average outstanding)
  PBoC             pbc.gov.cn yearly "Money Supply" (货币供应量) tables

If a source fails, the previous copy of that series is kept from the existing
data/macro.json and the series id is listed in "failed"; the job never aborts.

19 Dec 2026: FRED's CDN (Akamai) answers fredgraph.csv with HTTP 403 "Access Denied" for part of the
series on a run (9 of 14 at 05:34 UTC), whatever the User-Agent. FRED requests are paced, a 403/429 is retried
once after a pause, and a series FRED still refuses comes from the official free, keyless source behind it
(fallbacks, see below). Only when the fallback fails too is the previous copy kept and the id listed in "failed".
"""
import csv, datetime as dt, io, json, os, random, re, sys, time, urllib.error, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "macro.json")
# FRED's CDN stalls requests with a bare browser UA, so use an honest bot UA by
# default; a browser UA is used only for pbc.gov.cn.
UA = "rp-terminal-data/1.0 (+https://github.com/AtenRa-Tech/rp-terminal)"
BROWSER_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/128.0 Safari/537.36")
NOW = dt.datetime.now(dt.timezone.utc)
TODAY = NOW.date()
MONTHLY_START = "2012-01-01"
STALE_DAYS = json.load(open(os.path.join(ROOT, "shared", "freshness.json")))["monthly_days"]  # ONE monthly limit (shared/freshness.json), age <= limit ok

FRED = {
    # id: (title, units, freq)
    "M2SL":     ("US M2 money stock", "Billions of USD, SA", "Monthly"),
    "DEXUSEU":  ("USD per EUR (spot)", "USD per EUR", "Daily"),
    "DEXJPUS":  ("JPY per USD (spot)", "JPY per USD", "Daily"),
    "DEXCHUS":  ("CNY per USD (spot)", "CNY per USD", "Daily"),
    "DTWEXBGS": ("Nominal broad US dollar index", "Index Jan 2006=100", "Daily"),
    "DGS10":    ("US 10-year Treasury yield", "Percent", "Daily"),
    "DFII10":   ("US 10-year TIPS real yield", "Percent", "Daily"),
    "WALCL":    ("Fed total assets (balance sheet)", "Millions of USD", "Weekly (Wed)"),
    "WTREGEN":  ("Treasury General Account (TGA), week average", "Millions of USD", "Weekly (Wed)"),
    "WDTGAL":   ("Treasury General Account (TGA), Wednesday level", "Millions of USD", "Weekly (Wed)"),
    "RRPONTSYD": ("Fed overnight reverse repo (ON RRP)", "Billions of USD", "Daily"),
    "DGS2":     ("US 2-year Treasury yield", "Percent", "Daily"),
    "T10Y2Y":   ("10-year minus 2-year Treasury spread (2s10s)", "Percentage points", "Daily"),
    "SP500":    ("S&P 500 index", "Index", "Daily"),
}



def write_json(path, obj):
    """Atomic write; refuses NaN/Infinity so a bad value can never corrupt the file."""
    s = json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(s)
    os.replace(tmp, path)

def get(url, timeout=45, tries=3, ua=None):
    """Signature unchanged (offline tests monkeypatch get with a 1-arg mock): FRED CSV requests get FRED_HEADERS here."""
    last = None
    for i in range(tries):
        try:
            h = {"User-Agent": ua or UA, "Accept": "*/*", "Cache-Control": "no-cache"}
            if "fred.stlouisfed.org/graph/fredgraph.csv" in url:
                h.update(FRED_HEADERS)
            req = urllib.request.Request(url, headers=h)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa
            last = e
            time.sleep(2 * (i + 1))
    raise last


FRED_PACE_S = 1.5          # polite pause (+ jitter) between FRED CSV requests
FRED_403_PAUSE_S = 3.0     # one more try after this pause when FRED answers 403 / 429
FRED_TIMEOUT_S = 8         # short timeout, one attempt: a FRED hang goes straight to the fallback
FRED_HEADERS = {"Accept": "text/csv,*/*", "Accept-Language": "en-US,en;q=0.9"}
_fred_calls = [0]


def _pace():
    if _fred_calls[0]:
        time.sleep(FRED_PACE_S + random.uniform(0, 0.75))
    _fred_calls[0] += 1


def fred(sid):
    _pace()
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"
    try:
        raw = get(url, timeout=FRED_TIMEOUT_S, tries=1).decode("utf-8")
    except urllib.error.HTTPError as e:
        if e.code not in (403, 429):
            raise
        time.sleep(FRED_403_PAUSE_S + random.uniform(0, 2))
        raw = get(url, timeout=FRED_TIMEOUT_S, tries=1).decode("utf-8")
    rows = list(csv.reader(io.StringIO(raw)))
    if not rows or len(rows[0]) < 2 or rows[0][1] != sid:
        raise ValueError(f"unexpected FRED CSV header: {rows[:1]}")
    pts = []
    for d, v in rows[1:]:
        if v not in (".", ""):
            pts.append([d, float(v)])
    if not pts:
        raise ValueError("no observations")
    return pts


# ---- H.10 fallback for the three daily FX series (7 Dec 2026) --------------------------------------------------------------------------
# FRED stopped updating DEXUSEU / DEXJPUS / DEXCHUS on 2026-11-23 while the Fed's own H.10 release of 30 Nov already had 23-27 Nov. FRED's
# series ARE the H.10 values. When FRED's newest observation is more than one day old we fetch the H.10 page; if H.10 has any newer day than
# FRED we append those days and record source=h10 in the series metadata (value_sources / latest_source). The 14-day stale alarm
# (shared/freshness.json h10_days) is untouched: it still fires if BOTH sources stop.
# Source: the H.10 release pages (historical rates, one page per currency, full daily history, updated with every Monday release). NOT the Data
# Download Program: its DDP datadownload/Output.aspx CSV and FRB_h10_xml.zip carried ND for 24-27 Nov on 7 Dec (they lag the release itself).
# KNOWN EXPIRY 2027-03-31: the Fed announced that the DDP preformatted data packages are retired on 31 Mar 2027 and the DDP pages removed on 1 Jul 2027
# (federalreserve.gov/releases/h10/current/). The hist pages are release pages, not the DDP, and nothing says they go, but they sit next to it, so we treat
# 31 Mar 2027 as the date they may move. tests/tfxh10_expiry.py FAILS from 2027-03-01 UTC until someone checks the three pages still serve and still parse
# and bumps H10_SOURCE_REVIEWED below (or moves the source). If the pages do move, the fallback logs "H.10 fallback failed" and the series stays on FRED
# (the 14-day stale alarm then does its job); no custom DDP endpoint is used.
H10_KNOWN_EXPIRY = "2027-03-31"
H10_SOURCE_REVIEWED = "2026-12-07"  # last date a person confirmed the hist pages serve and parse; bump it when you re-check them
H10_FETCH_AFTER_DAYS = 1  # only fetch the H.10 page when FRED's newest observation is more than 1 day old (CNG, 7 Dec)
H10_BASE = "https://www.federalreserve.gov/releases/h10/hist/dat00_{}.htm"
H10_PAGES = {"DEXUSEU": ("eu", "Euro"), "DEXJPUS": ("ja", "Yen"), "DEXCHUS": ("ch", "Renminbi")}  # page code, word in the page's table title
_H10_ROW = re.compile(r'<th[^>]*>\s*(\d{1,2}-[A-Za-z]{3}-\d{2})\s*</th>\s*<td[^>]*>\s*([0-9.]+|ND)\s*</td>')


def parse_h10_hist(html, word=None):
    """H.10 'Historical Rates' page -> [[YYYY-MM-DD, value], ...] ascending, ND (no data) days dropped. Raises on an unexpected page."""
    m = re.search(r'title="Historical Rates for the ([^"]*)"', html)
    if word and not (m and word.lower() in m.group(1).lower()):
        raise ValueError(f"H.10 page is not the {word} table ({m.group(1).strip() if m else 'no table title'})")
    pts = []
    for d, v in _H10_ROW.findall(html):
        if v == "ND":
            continue
        pts.append([dt.datetime.strptime(d.title(), "%d-%b-%y").strftime("%Y-%m-%d"), float(v)])
    if len(pts) < 1000 or any(a[0] >= b[0] for a, b in zip(pts, pts[1:])):
        raise ValueError(f"H.10 page parsed to {len(pts)} rows or is not ascending")
    return pts


def h10_merge(fred_pts, h10_pts):
    """(points, value_sources). If H.10's newest date is later than FRED's, FRED's points are kept and H.10's newer days are appended (source=h10
    for those values). Same newest date (or H.10 behind) stays on FRED. The overlap (>= 3 shared days, last 20) must agree to 0.1% or the page is rejected."""
    f_last, h_last = fred_pts[-1][0], h10_pts[-1][0]
    vs = {"fred": {"through": f_last}}
    if h_last <= f_last:
        return fred_pts, vs
    fd = dict(fred_pts); hd = dict(h10_pts)
    common = sorted(set(fd) & set(hd))[-20:]
    if len(common) < 3 or any(abs(fd[d] - hd[d]) > 0.001 * abs(fd[d]) for d in common):
        raise ValueError("H.10 overlap with FRED does not match; not used")
    new = [p for p in h10_pts if p[0] > f_last]
    vs["h10"] = {"from": new[0][0], "through": new[-1][0]}
    return fred_pts + new, vs


def h10_fx(sid, fred_pts, fetch=None):
    """Points + metadata for one FX series: FRED, plus any newer H.10 days when H.10's latest date is after FRED's. Never raises: an H.10
    problem leaves FRED as is (and is printed as a warning). The page is only fetched when FRED's newest observation is more than H10_FETCH_AFTER_DAYS old."""
    fetch = fetch or get
    meta = {"latest_source": "fred", "value_sources": {"fred": {"through": fred_pts[-1][0]}}}
    if (TODAY - dt.date.fromisoformat(fred_pts[-1][0])).days <= H10_FETCH_AFTER_DAYS:
        return fred_pts, meta
    code, word = H10_PAGES[sid]
    try:
        h10 = parse_h10_hist(fetch(H10_BASE.format(code)).decode("utf-8", "replace"), word)
        pts, vs = h10_merge(fred_pts, h10)
    except Exception as e:  # noqa
        print(f"WARNING H.10 fallback failed for {sid}: {e}; staying on FRED (last {fred_pts[-1][0]})", file=sys.stderr)
        return fred_pts, dict(meta, h10_error=str(e)[:160])
    if "h10" in vs:
        print(f"{sid}: FRED stops at {vs['fred']['through']}, Fed H.10 has {vs['h10']['from']}..{vs['h10']['through']}: using H.10 for those days")
        return pts, {"latest_source": "h10", "value_sources": vs}
    return fred_pts, {"latest_source": "fred", "value_sources": vs}


def ecb_m2():
    url = ("https://data-api.ecb.europa.eu/service/data/BSI/M.U2.Y.V.M20.X.1.U2.2300.Z01.E"
           "?format=csvdata&startPeriod=2011-01")
    raw = get(url).decode("utf-8")
    pts = []
    for r in csv.DictReader(io.StringIO(raw)):
        if r.get("OBS_VALUE"):
            pts.append([r["TIME_PERIOD"] + "-01", float(r["OBS_VALUE"])])
    if not pts:
        raise ValueError("ECB: no observations")
    return pts


def boj_m2():
    url = ("https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en"
           "&db=MD02&startDate=201101&code=MAM1NAM2M2MO")
    d = json.loads(get(url))
    if str(d.get("STATUS")) != "200":
        raise ValueError(f"BOJ status {d.get('STATUS')} {d.get('MESSAGE')}")
    v = d["RESULTSET"][0]["VALUES"]
    pts = []
    for ym, val in zip(v["SURVEY_DATES"], v["VALUES"]):
        if val is None or val == "":
            continue
        ym = str(ym)
        pts.append([f"{ym[:4]}-{ym[4:6]}-01", float(val)])
    if not pts:
        raise ValueError("BOJ: no observations")
    return pts


PBOC = "https://www.pbc.gov.cn"


def _dec(b):
    for enc in ("utf-8", "gb18030"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode("utf-8", "ignore")


def pboc_m2(prev_pts):
    """Scrape PBoC yearly Money Supply tables. Completed years already present
    in prev_pts (12 months) are reused instead of re-fetched."""
    have = {}
    for d, v in prev_pts or []:
        have.setdefault(d[:4], []).append([d, v])
    idx = _dec(get(PBOC + "/diaochatongjisi/116219/116319/index.html", ua=BROWSER_UA))
    years = {}
    for m in re.finditer(r"116319/([0-9a-z]+)/index\.html'>(\d{4})年统计数据", idx):
        years[m.group(2)] = m.group(1)
    links = {}
    for m in re.finditer(r"116319/([0-9a-z]+)/([0-9a-z]+)/index\.html'[^>]*>货币统计概览", idx):
        links[m.group(1)] = m.group(2)
    out = []
    for y in sorted(years):
        if y < MONTHLY_START[:4]:
            continue
        if int(y) < TODAY.year - 1 and len(have.get(y, [])) == 12:
            out += have[y]
            continue
        yid = years[y]
        if yid not in links:
            continue
        page = _dec(get(f"{PBOC}/diaochatongjisi/116219/116319/{yid}/{links[yid]}/index.html", ua=BROWSER_UA))
        t = re.sub(r"\s+", " ", page)
        m = (re.search(r'href="([^"]+\.htm)"[^>]*title="货币供应量表"', t)
             or re.search(r'货币供应量.{0,400}?href="([^"]+\.htm)"', t))
        if not m:
            raise ValueError(f"PBoC {y}: Money Supply htm link not found")
        href = m.group(1)
        href = href if href.startswith("http") else PBOC + href
        tab = _dec(get(href.replace("http://", "https://"), ua=BROWSER_UA))
        txt = re.sub(r"&nbsp;", " ", re.sub(r"<[^>]+>", " ", tab))
        txt = re.sub(r"\s+", " ", txt)
        labels = re.findall(r"\b(20\d\d)\.(\d{1,2})\b", txt.split("货币和准货币")[0])
        mrow = re.search(r"货币和准货币\s*[（(]M2[)）]\s*((?:-?[\d,]+\.?\d*\s*)+)", txt)
        if not labels or not mrow:
            raise ValueError(f"PBoC {y}: could not parse table")
        vals = [float(x.replace(",", "")) for x in mrow.group(1).split()]
        for (yy, mm), v in zip(labels, vals):
            out.append([f"{yy}-{int(mm):02d}-01", v])
    out = sorted({d: v for d, v in out}.items())
    if not out:
        raise ValueError("PBoC: no observations")
    return [list(x) for x in out]


def monthly_avg(daily):
    """Average of daily obs per calendar month; only complete months."""
    # a month counts as complete only once the series has an observation in a
    # later month (FRED's H.10 rates lag by about a week)
    cur = daily[-1][0][:7] if daily else TODAY.strftime("%Y-%m")
    acc = {}
    for d, v in daily:
        k = d[:7]
        if k < cur:
            acc.setdefault(k, []).append(v)
    return [[k + "-01", round(sum(v) / len(v), 6)] for k, v in sorted(acc.items())]


def finalize(prev, out):
    """15 Oct (#27): 'checked_at' = time of this successful fetch, written EVERY run, so the alarm can tell 'fetch ran' from 'fetch stopped'.
    'updated' = time the content last changed (kept from prev when nothing changed). Neither is data time: each series keeps its own
    last_date, and freshness / stale labels use last_date only. Returns (out, content_changed)."""
    if prev:
        a = dict(prev); b = dict(out)
        for k in ("updated", "checked_at"): a.pop(k, None); b.pop(k, None)
        if json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True):
            return dict(out, updated=prev.get("updated") or out["updated"]), False
    return out, True



# ---- Free official fallbacks when FRED refuses a series (19 Dec 2026) -------------------------------------------------------------
# Each fallback returns [[YYYY-MM-DD, value], ...] ascending in the SAME units and decimals as the FRED series. It is merged onto the
# previous copy of the series (history kept, fallback values for its own dates, newer days appended) and only used when it agrees with the
# stored FRED values on the dates both have (>= 1 shared day in the last 45 calendar days, every shared day within tolerance).
#   DEXUSEU / DEXJPUS / DEXCHUS  Fed H.10 historical rates pages (same pages as h10_fx)
#   DTWEXBGS                     Fed H.10 nominal broad dollar index, daily  https://www.federalreserve.gov/releases/h10/summary/jrxwtfb_nb.htm
#   DGS10 / DGS2 / T10Y2Y        US Treasury daily par yield curve CSV (T10Y2Y = 10 Yr - 2 Yr)
#   DFII10                       US Treasury daily par real yield curve CSV (10 YR)
#   SP500                        CNBC .SPX daily bars (closed sessions only)
#   RRPONTSYD                    NY Fed reverse repo operations API (sum of totalAmtAccepted per day, billions)
#   WALCL / WTREGEN / WDTGAL     Fed H.4.1 current release (Wednesday level of total assets / TGA, week average of TGA)
#   M2SL                         Fed H.6 current release, Table 1, M2 seasonally adjusted
MAX_FALLBACK_GAP_DAYS = 40  # monthly M2 can be ~31 days apart; anything larger means a hole, so keep the stored copy
FALLBACK_TOL = {  # absolute tolerance on shared days, in the series' units
    "DEXUSEU": 0.00005, "DEXJPUS": 0.005, "DEXCHUS": 0.00005, "DTWEXBGS": 0.00005,
    "DGS10": 0.0001, "DGS2": 0.0001, "DFII10": 0.0001, "T10Y2Y": 0.0001,
    "SP500": 0.006, "RRPONTSYD": 0.0006, "WALCL": 0.5, "WTREGEN": 0.5, "WDTGAL": 0.5, "M2SL": 0.05,
}
BROAD_URL = "https://www.federalreserve.gov/releases/h10/summary/jrxwtfb_nb.htm"
TSY_CSV = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/"
           "{y}/all?type={t}&field_tdr_date_value={y}&page&_format=csv")
CNBC_SPX = "https://ts-api.cnbc.com/harmony/app/charts/1Y.json?symbol=.SPX"
NYFED_RRP = "https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json"
H41_URL = "https://www.federalreserve.gov/releases/h41/current/default.htm"
H6_URL = "https://www.federalreserve.gov/releases/h6/current/default.htm"
FALLBACK_NAME = {
    "DEXUSEU": "Fed H.10", "DEXJPUS": "Fed H.10", "DEXCHUS": "Fed H.10", "DTWEXBGS": "Fed H.10 broad dollar index",
    "DGS10": "US Treasury daily par yield curve", "DGS2": "US Treasury daily par yield curve",
    "T10Y2Y": "US Treasury daily par yield curve (10Y minus 2Y)", "DFII10": "US Treasury daily par real yield curve",
    "SP500": "CNBC .SPX daily closes", "RRPONTSYD": "NY Fed reverse repo operations",
    "WALCL": "Fed H.4.1", "WTREGEN": "Fed H.4.1", "WDTGAL": "Fed H.4.1", "M2SL": "Fed H.6",
}


def _ascending(pts, sid, min_rows=1):
    pts = sorted([d, float(v)] for d, v in pts)
    out = []
    for p in pts:  # last value wins on a duplicate date
        if out and out[-1][0] == p[0]:
            out[-1] = p
        else:
            out.append(p)
    if len(out) < min_rows:
        raise ValueError(f"{sid} fallback parsed to {len(out)} rows")
    return out


def fb_h10_fx(sid, fetch=None):
    fetch = fetch or get
    code, word = H10_PAGES[sid]
    return parse_h10_hist(fetch(H10_BASE.format(code)).decode("utf-8", "replace"), word)


def fb_broad(sid="DTWEXBGS", fetch=None):
    fetch = fetch or get
    html = fetch(BROAD_URL).decode("utf-8", "replace")
    if "Broad Dollar Index" not in html:
        raise ValueError("H.10 broad dollar index page not recognised")
    pts = [[dt.datetime.strptime(d.title(), "%d-%b-%y").strftime("%Y-%m-%d"), float(v)] for d, v in _H10_ROW.findall(html) if v != "ND"]
    return _ascending(pts, sid, 1000)


def _tsy_year(kind, year, fetch):
    raw = fetch(TSY_CSV.format(y=year, t=kind)).decode("utf-8-sig", "replace")
    rows = list(csv.DictReader(io.StringIO(raw)))
    if not rows or "Date" not in rows[0]:
        raise ValueError(f"Treasury {kind} {year}: unexpected CSV header")
    return rows


def fb_treasury(sid, fetch=None):
    fetch = fetch or get
    kind = "daily_treasury_real_yield_curve" if sid == "DFII10" else "daily_treasury_yield_curve"
    rows = []
    for y in (TODAY.year - 1, TODAY.year):  # two years so the overlap with the stored series survives early January
        try:
            rows += _tsy_year(kind, y, fetch)
        except Exception:
            if y == TODAY.year:
                raise
    cols = {"DGS10": ("10 Yr",), "DGS2": ("2 Yr",), "DFII10": ("10 YR", "10 Yr"), "T10Y2Y": ("10 Yr", "2 Yr")}[sid]
    pts = []
    for r in rows:
        try:
            vals = [r.get(c) for c in cols]
            if any(v is None for v in vals):
                vals = [next((r[k] for k in r if k and k.strip().upper() == c.upper()), None) for c in cols]
            if any(v in (None, "", "N/A") for v in vals):
                continue
            d = dt.datetime.strptime(r["Date"].strip(), "%m/%d/%Y").strftime("%Y-%m-%d")
            v = round(float(vals[0]) - float(vals[1]), 2) if sid == "T10Y2Y" else float(vals[0])
            pts.append([d, v])
        except (KeyError, ValueError):
            continue
    return _ascending(pts, sid, 20)


def _us_session_closed(day, now=None):
    """True once the NYSE regular session of 'day' (YYYY-MM-DD) is over (16:00 America/New_York + 30 min), judged in UTC."""
    now = now or NOW
    d = dt.date.fromisoformat(day)
    # US daylight time: second Sunday of March to first Sunday of November
    def nth_sunday(y, m, n):
        x = dt.date(y, m, 1); x += dt.timedelta(days=(6 - x.weekday()) % 7); return x + dt.timedelta(weeks=n - 1)
    dst = nth_sunday(d.year, 3, 2) <= d < nth_sunday(d.year, 11, 1)
    close = dt.datetime(d.year, d.month, d.day, 16, 30, tzinfo=dt.timezone.utc) + dt.timedelta(hours=4 if dst else 5)
    return now >= close


def fb_cnbc_spx(sid="SP500", fetch=None):
    fetch = fetch or get
    j = json.loads(fetch(CNBC_SPX))
    bars = (j.get("barData") or {}).get("priceBars") or []
    pts = []
    for b in bars:
        t = str(b.get("tradeTime") or "")
        c = b.get("close")
        if len(t) < 8 or c in (None, ""):
            continue
        d = f"{t[:4]}-{t[4:6]}-{t[6:8]}"
        if not _us_session_closed(d):
            continue  # today's bar is still moving: not a close
        pts.append([d, round(float(c), 2)])
    return _ascending(pts, sid, 20)


def fb_nyfed_rrp(sid="RRPONTSYD", fetch=None):
    fetch = fetch or get
    ops = (json.loads(fetch(NYFED_RRP)).get("repo") or {}).get("operations") or []
    tot = {}
    for o in ops:
        if o.get("operationType") != "Reverse Repo" or o.get("operationDate") is None or o.get("totalAmtAccepted") is None:
            continue
        tot[o["operationDate"]] = tot.get(o["operationDate"], 0.0) + float(o["totalAmtAccepted"]) / 1e9
    return _ascending([[d, round(v, 3)] for d, v in tot.items()], sid, 20)


def _tables(html):
    out = []
    for tb in re.findall(r"<table.*?</table>", html, re.S):
        rows = []
        for tr in re.findall(r"<tr.*?</tr>", tb, re.S):
            rows.append([re.sub(r"\s+", " ", _unescape(re.sub(r"<[^>]+>", " ", c))).strip() for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, re.S)])
        out.append(rows)
    return out


def _unescape(s):
    import html as _h
    return _h.unescape(s).replace("\xa0", " ")


def _num(s):
    return float(s.replace(",", "").strip())


def parse_h41(html):
    """Fed H.4.1 current release -> {sid: [[wednesday, value]]} for WALCL, WTREGEN (week average) and WDTGAL (Wednesday level), millions of USD."""
    tables = _tables(html)
    res = {}
    for rows in tables:
        head = " ".join(" ".join(r) for r in rows[:3])
        m = re.search(r"Wednesday ([A-Z][a-z]{2})\.? (\d{1,2}), (\d{4})", head)
        if not m:
            continue
        wed = dt.datetime.strptime(f"{m.group(1)} {m.group(2)} {m.group(3)}", "%b %d %Y").strftime("%Y-%m-%d")
        if "Averages of daily figures" in head:
            for r in rows:
                if r and r[0].startswith("U.S. Treasury, General Account") and len(r) >= 5:
                    res["WTREGEN"] = [[wed, _num(r[1])]]
                    res["WDTGAL"] = [[wed, _num(r[-1])]]
        if "Eliminations from consolidation" in head:
            for r in rows:
                if r and r[0] == "Total assets":
                    nums = [c for c in r[1:] if re.fullmatch(r"[\d,]+", c.strip())]
                    if nums:
                        res["WALCL"] = [[wed, _num(nums[0])]]
    if not res:
        raise ValueError("H.4.1 current release: no Wednesday table found")
    return res


def parse_h6(html):
    """Fed H.6 current release, Table 1 -> [[YYYY-MM-01, M2 seasonally adjusted, billions of USD], ...]."""
    months = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
    for rows in _tables(html):
        head = " ".join(" ".join(r) for r in rows[:3])
        if not (rows and rows[0] and rows[0][0] == "Date" and "Seasonally adjusted" in head and "M2" in head):
            continue
        pts = []
        for r in rows:
            m = re.fullmatch(r"([A-Za-z]{3,9})\.?\s+(\d{4})", r[0]) if r else None
            if m and m.group(1)[:3].lower() in months and len(r) > 2:
                try:
                    pts.append([f"{m.group(2)}-{months[m.group(1)[:3].lower()]:02d}-01", _num(r[2])])
                except ValueError:
                    continue
        return _ascending(pts, "M2SL", 6)
    raise ValueError("H.6 current release: Table 1 not found")


def fallback(sid, fetch=None):
    fetch = fetch or get
    if sid in H10_PAGES:
        return fb_h10_fx(sid, fetch)
    if sid == "DTWEXBGS":
        return fb_broad(sid, fetch)
    if sid in ("DGS10", "DGS2", "DFII10", "T10Y2Y"):
        return fb_treasury(sid, fetch)
    if sid == "SP500":
        return fb_cnbc_spx(sid, fetch)
    if sid == "RRPONTSYD":
        return fb_nyfed_rrp(sid, fetch)
    if sid in ("WALCL", "WTREGEN", "WDTGAL"):
        r = parse_h41(fetch(H41_URL).decode("utf-8", "replace"))
        if sid not in r:
            raise ValueError(f"H.4.1 current release: {sid} row not found")
        return r[sid]
    if sid == "M2SL":
        return parse_h6(fetch(H6_URL).decode("utf-8", "replace"))
    raise ValueError(f"no fallback for {sid}")


def merge_fallback(sid, prev_pts, fb_pts):
    """Previous stored points + fallback. Needs >= 1 shared day within the last 45 days, and every shared day within tolerance.
    Agreement is checked on the shared days of the last 45 days only: the NY Fed RRP history differs from FRED on about 30 older days
    (small extra operations), while its recent days match exactly. Stored history is never rewritten: only fallback days AFTER the stored
    last date are appended, and only if they follow it within MAX_FALLBACK_GAP_DAYS."""
    if not prev_pts:
        return [list(p) for p in fb_pts], {"fallback_days": len(fb_pts)}
    pd, fd = dict(prev_pts), dict(fb_pts)
    last_prev = prev_pts[-1][0]
    ref = max(last_prev, fb_pts[-1][0])
    shared = sorted(set(pd) & set(fd))
    recent = [d for d in shared if (dt.date.fromisoformat(ref) - dt.date.fromisoformat(d)).days <= 45]
    if not recent:
        raise ValueError(f"{sid} fallback has no shared day with the stored series in the last 45 days")
    tol = FALLBACK_TOL.get(sid, 0.0)
    bad = [(d, pd[d], fd[d]) for d in recent if abs(pd[d] - fd[d]) > tol]
    if bad:
        raise ValueError(f"{sid} fallback disagrees with stored FRED values on {len(bad)} recent day(s), e.g. {bad[-3:]}")
    new = [[d, fd[d]] for d in sorted(fd) if d > last_prev]
    if new and (dt.date.fromisoformat(new[0][0]) - dt.date.fromisoformat(last_prev)).days > MAX_FALLBACK_GAP_DAYS:
        raise ValueError(f"{sid} fallback starts at {new[0][0]}, too far after the stored last date {last_prev}")
    return [[d, v] for d, v in prev_pts] + new, {"shared_days": len(recent), "new_days": len(new)}


def main():
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT, encoding="utf-8"))
        except Exception:
            prev = {}
    pser = prev.get("series", {})
    series, failed, full = {}, [], {}

    def keep_prev(sid, err):
        failed.append({"id": sid, "error": str(err)[:200]})
        if sid in pser:
            s = dict(pser[sid]); s["stale_copy"] = True
            series[sid] = s
        print(f"FAILED {sid}: {err}", file=sys.stderr)

    def put(sid, title, units, freq, source, pts, start, meta=None):
        p = [x for x in pts if x[0] >= start]
        series[sid] = {"title": title, "units": units, "freq": freq, "source": source,
                       "last_date": pts[-1][0], "points": p}
        if meta:
            series[sid].update(meta)

    for sid, (title, units, freq) in FRED.items():
        try:
            pts = fred(sid)
            meta, src = None, f"FRED {sid}"
            if sid in H10_PAGES:  # 7 Dec: Fed H.10 fills in whenever it has a newer day than FRED (page fetched only when FRED is > 1 day old)
                pts, meta = h10_fx(sid, pts)
                if meta["latest_source"] == "h10":
                    vs = meta["value_sources"]
                    src = f"Fed H.10 from {vs['h10']['from']} (FRED {sid} through {vs['fred']['through']})"
            full[sid] = pts
            # full history for every FRED series (daily ones too), so rarity scans see the real record
            put(sid, title, units, freq, src, pts, "", meta)
        except Exception as e:
            # 19 Dec: FRED refused / failed -> official free fallback, merged onto the stored copy; previous copy kept only if that fails too
            try:
                fb = fallback(sid)
                prev_pts = (pser.get(sid) or {}).get("points") or []
                pts, info = merge_fallback(sid, prev_pts, fb)
                meta, src = {"latest_source": "fallback", "fallback": dict(info, name=FALLBACK_NAME[sid], fred_error=str(e)[:160])}, \
                    f"{FALLBACK_NAME[sid]} (FRED {sid} unavailable: {str(e)[:60]})"
                if sid in H10_PAGES:
                    meta.update(latest_source="h10", value_sources={"h10": {"through": pts[-1][0]}})
                full[sid] = pts
                put(sid, title, units, freq, src, pts, "", meta)
                print(f"{sid}: FRED failed ({e}); fallback {FALLBACK_NAME[sid]} used, last {pts[-1][0]}, {info}", file=sys.stderr)
            except Exception as e2:
                keep_prev(sid, f"{e}; fallback failed: {e2}")

    extra = [
        ("EA_M2_ECB", "Euro area M2 (ECB)", "Millions of EUR, SA, end of month", "Monthly",
         "ECB Data Portal BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E", ecb_m2),
        ("JP_M2_BOJ", "Japan M2 (BOJ)", "100 millions of JPY, NSA, monthly average outstanding", "Monthly",
         "Bank of Japan stat-search API MD02/MAM1NAM2M2MO", boj_m2),
        ("CN_M2_PBOC", "China M2 (PBoC)", "100 millions of CNY, NSA, end of month", "Monthly",
         "People's Bank of China, Money Supply table (pbc.gov.cn)",
         lambda: pboc_m2(pser.get("CN_M2_PBOC", {}).get("points"))),
    ]
    for sid, title, units, freq, src, fn in extra:
        try:
            pts = fn()
            full[sid] = pts
            put(sid, title, units, freq, src, pts, MONTHLY_START)
        except Exception as e:
            keep_prev(sid, e)

    # Monthly-average FX (computed from the daily H.10 series)
    for sid, title, units in (("DEXUSEU", "USD per EUR, monthly average", "USD per EUR"),
                              ("DEXJPUS", "JPY per USD, monthly average", "JPY per USD"),
                              ("DEXCHUS", "CNY per USD, monthly average", "CNY per USD")):
        mid = sid + "_MAVG"
        if sid in full:
            pts = monthly_avg(full[sid])
            put(mid, title, units, "Monthly (avg of daily, complete months)",
                f"Computed from {series[sid]['source']}" if series.get(sid, {}).get("latest_source") == "h10" else f"Computed from FRED {sid}", pts, MONTHLY_START)
        elif mid in pser:
            series[mid] = dict(pser[mid], stale_copy=True)

    # ---- Global M2 in USD -------------------------------------------------
    def asdict(sid):
        return {d: v for d, v in series.get(sid, {}).get("points", [])}

    comp_def = {
        "US": ("M2SL", None, lambda v, fx: v),                       # bn USD
        "EA": ("EA_M2_ECB", "DEXUSEU_MAVG", lambda v, fx: v / 1e3 * fx),  # EUR mn -> USD bn
        "JP": ("JP_M2_BOJ", "DEXJPUS_MAVG", lambda v, fx: v / 10 / fx),   # 100mn JPY -> USD bn
        "CN": ("CN_M2_PBOC", "DEXCHUS_MAVG", lambda v, fx: v / 10 / fx),  # 100mn CNY -> USD bn
    }
    data = {k: (asdict(m), asdict(f) if f else None) for k, (m, f, _) in comp_def.items()}
    months = sorted(set.intersection(*[set(d[0]) for d in data.values()]))
    pts, checks_ok = [], True
    for mth in months:
        row = {}
        ok = True
        for k, (m2, fx) in data.items():
            if fx is not None and mth not in fx:
                ok = False; break
            row[k] = comp_def[k][2](m2[mth], fx[mth] if fx is not None else None)
        if not ok:
            continue
        total = sum(row.values())
        diff = abs(total - (row["US"] + row["EA"] + row["JP"] + row["CN"]))
        checks_ok &= diff < 1e-6
        pts.append([mth, round(total, 3), round(row["US"], 3), round(row["EA"], 3),
                    round(row["JP"], 3), round(row["CN"], 3)])
    comps = {}
    for k, (m, f, _) in comp_def.items():
        s = series.get(m, {})
        ld = s.get("last_date")
        age = (TODAY - dt.date.fromisoformat(ld)).days if ld else None
        comps[k] = {"series": m, "source": s.get("source"), "last_date": ld,
                    "fx_series": f, "fx_last_date": series.get(f, {}).get("last_date") if f else None,
                    "age_days": age, "stale": (age is None or age > STALE_DAYS),
                    "failed_this_run": any(x["id"] == m for x in failed)}
    latest = pts[-1] if pts else None
    # verify the rounded latest row too
    sum_check = None
    if latest:
        s4 = round(sum(latest[2:6]), 3)
        sum_check = {"month": latest[0], "total": latest[1], "sum_of_components": s4,
                     "abs_diff": round(abs(s4 - latest[1]), 6), "ok": abs(s4 - latest[1]) < 0.01}
    if not pts and prev.get("global_m2", {}).get("points"):
        failed.append({"id": "global_m2", "error": "no complete month could be built; previous copy kept"})
        prev["global_m2"]["stale_copy"] = True
        global_m2_prev = prev["global_m2"]
    else:
        global_m2_prev = None
    global_m2 = {
        "title": "Global M2 (US + Euro area + Japan + China) in USD",
        "units": "Billions of USD",
        "method": ("Each economy's M2 converted to USD with the monthly average of the FRED H.10 daily rate "
                   "(DEXUSEU, DEXJPUS, DEXCHUS). Total computed only for months where all four components "
                   "AND all FX averages exist; no forward-filling. Note: definitions differ (US monthly avg SA, "
                   "EA end-of-month SA, JP monthly avg NSA, CN end-of-month NSA)."),
        "columns": ["date", "total", "US", "EA", "JP", "CN"],
        "latest_complete_month": latest[0] if latest else None,
        "last_date": latest[0] if latest else None,
        "components": comps,
        "stale_components": [k for k, c in comps.items() if c["stale"]],
        "sum_check": {"all_months_ok": checks_ok, "latest": sum_check},
        "points": pts,
    }

    if global_m2_prev:
        global_m2 = global_m2_prev
        pts = []
    # ---- constant-currency global M2 (FX held at the 2015 average) ----------
    fxbase = {}
    for f in ("DEXUSEU_MAVG", "DEXJPUS_MAVG", "DEXCHUS_MAVG"):
        v = [x for d, x in series.get(f, {}).get("points", []) if d.startswith("2015-")]
        if len(v) == 12:
            fxbase[f] = sum(v) / 12
    if len(fxbase) == 3 and not global_m2_prev:
        cc = {"US": lambda v: v, "EA": lambda v: v / 1e3 * fxbase["DEXUSEU_MAVG"],
              "JP": lambda v: v / 10 / fxbase["DEXJPUS_MAVG"], "CN": lambda v: v / 10 / fxbase["DEXCHUS_MAVG"]}
        m2d = {k: asdict(comp_def[k][0]) for k in cc}
        for row in pts:
            mth = row[0]
            row.append(round(sum(cc[k](m2d[k][mth]) for k in cc), 3))
        global_m2["columns"].append("total_cc")
        global_m2["constant_currency"] = {
            "column": "total_cc", "fx_base": "2015 average of the monthly-average FX rates",
            "fx": {k: round(v, 6) for k, v in fxbase.items()},
            "why": "Holding FX fixed removes the dollar's effect on the USD total, so changes reflect local money growth only."}

    # ---- US net liquidity = Fed balance sheet - TGA - ON RRP (weekly, Wednesdays) ----
    net_liq = None
    def pts_of(sid):
        return full.get(sid) or series.get(sid, {}).get("points") or []
    walcl, tga_avg_p, tga_lvl_p, rrp = pts_of("WALCL"), pts_of("WTREGEN"), pts_of("WDTGAL"), sorted(pts_of("RRPONTSYD"))
    if walcl and (tga_lvl_p or tga_avg_p) and rrp:
        import bisect
        tga_lvl, tga_avg = dict(tga_lvl_p), dict(tga_avg_p)
        rd = [d for d, _ in rrp]
        nl, spikes = [], []
        for d, w in walcl:
            t = tga_lvl.get(d)
            basis = "level"
            if t is None:
                t = tga_avg.get(d); basis = "avg"
            if t is None:
                continue
            i = bisect.bisect_right(rd, d) - 1          # RRP on that Wednesday, or the last day before it
            if i < 0 or (dt.date.fromisoformat(d) - dt.date.fromisoformat(rd[i])).days > 5:
                continue
            r = rrp[i][1]
            ta = tga_avg.get(d)
            nl.append([d, round(w / 1e3 - t / 1e3 - r, 1), round(w / 1e3, 1), round(t / 1e3, 1), round(r, 1),
                       round(w / 1e3 - ta / 1e3 - r, 1) if ta is not None else None,
                       round(ta / 1e3, 1) if ta is not None else None, basis])
            # quarter-end RRP spike: value at least 5x the median of the previous 20 business days and within 3 days of a quarter end
            prior = sorted(v for _, v in rrp[max(0, i - 21):i])
            med = prior[len(prior) // 2] if prior else None
            dd = dt.date.fromisoformat(rd[i])
            qe = any(abs((dd - dt.date(dd.year, m, {3: 31, 6: 30, 9: 30, 12: 31}[m])).days) <= 3 for m in (3, 6, 9, 12))
            if med is not None and r > 1 and r >= 5 * max(med, 0.1) and qe:
                spikes.append({"date": d, "rrp": round(r, 1), "median_prior_20d": round(med, 1)})
        if nl:
            net_liq = {"title": "US net liquidity (Fed balance sheet - TGA - ON RRP)", "units": "Billions of USD",
                       "freq": "Weekly (Wednesday)",
                       "columns": ["date", "net_liquidity", "walcl", "tga", "rrp", "net_liquidity_tga_week_avg", "tga_week_avg", "tga_basis"],
                       "method": ("WALCL (Wednesday level) - TGA Wednesday level (WDTGAL; falls back to the WTREGEN week average where the "
                                  "level is missing, flagged in tga_basis) - RRPONTSYD (ON RRP on that Wednesday, or the last business day "
                                  "before it, max 5 days). net_liquidity_tga_week_avg is the same with the WTREGEN week average."),
                       "rrp_quarter_end_spikes": spikes,
                       "source": "FRED WALCL, WDTGAL, WTREGEN, RRPONTSYD", "last_date": nl[-1][0], "points": nl}
    if net_liq is None and prev.get("net_liquidity"):
        net_liq = dict(prev["net_liquidity"], stale_copy=True)
        failed.append({"id": "net_liquidity", "error": "inputs missing; previous copy kept"})

    out = {"updated": NOW.strftime("%Y-%m-%dT%H:%M:%SZ"),
           "checked_at": NOW.strftime("%Y-%m-%dT%H:%M:%SZ"),
           "stale_threshold_days": STALE_DAYS,
           "failed": failed,
           "series": series,
           "global_m2": global_m2,
           "net_liquidity": net_liq}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    out, changed = finalize(prev, out)
    if not changed:
        print(f"macro.json: no data change; checked_at={out['checked_at']} (updated stays {out['updated']})")
    write_json(OUT, out)
    print(f"macro.json written: {len(series)} series, failed={[x['id'] for x in failed]}")
    for sid, s in series.items():
        print(f"  {sid:14s} last_date={s.get('last_date')} n={len(s.get('points', []))}")
    if latest:
        print("  GLOBAL_M2", latest, sum_check, "stale:", global_m2["stale_components"])
    if net_liq:
        print("  NET_LIQ", net_liq["points"][-1], "n", len(net_liq["points"]))


if __name__ == "__main__":
    main()
