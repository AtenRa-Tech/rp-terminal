#!/usr/bin/env python3
"""7 Dec 2026: DEXUSEU / DEXJPUS / DEXCHUS fall back to the Fed's own H.10 release pages whenever H.10 has a newer day than FRED.
The H.10 page is fetched only when FRED's newest observation is more than 1 day old. Each series records where its values came from (fred / h10).
The 14-day stale alarm is unchanged and still fires when BOTH sources stop. No network: every fetch is a mock."""
import copy, datetime as dt, importlib.util, io, json, os, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = []
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {x}"))
    if not c: F.append(n)
def load(today):
    spec = importlib.util.spec_from_file_location('fetch_macro_t', os.path.join(ROOT, 'scripts/fetch_macro.py')); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    m.TODAY = dt.date.fromisoformat(today); m.NOW = dt.datetime.fromisoformat(today + 'T00:30:00+00:00'); return m
def days(a, b):
    d = dt.date.fromisoformat(a); out = []
    while d <= dt.date.fromisoformat(b):
        if d.weekday() < 5: out.append(d.isoformat())
        d += dt.timedelta(days=1)
    return out
def val(sid, d, base): return round(base + (dt.date.fromisoformat(d).toordinal() % 97) / 1000, 4)
BASE = {'DEXUSEU': 1.08, 'DEXJPUS': 158.0, 'DEXCHUS': 6.6}; PAGE = {'DEXUSEU': ('eu', 'EU Euro'), 'DEXJPUS': ('ja', 'Japanese Yen'), 'DEXCHUS': ('ch', 'Chinese Renminbi')}
def fred_pts(sid, last): return [[d, val(sid, d, BASE[sid])] for d in days('2020-01-01', last)]
def h10_html(sid, last, nd=()):
    rows = ''.join('<tr>\n<th id="r1" headers="a1">%s </th>\n<td headers="a2 a1 r1">              %s      </td>\n</tr>\n' % (dt.date.fromisoformat(d).strftime('%d-%b-%y').lstrip('0').upper(), 'ND' if d in nd else '%.4f' % val(sid, d, BASE[sid])) for d in days('2020-01-01', last))
    return ('<table class="pubtables" title="Historical Rates for the %s   "><thead><th>Date</th><th>Rate</th></thead>%s</table>' % (PAGE[sid][1], rows)).encode()

# ---- pure merge: FRED lagging uses H.10, FRED current uses FRED
m = load('2026-12-08'); SID = 'DEXUSEU'
f = fred_pts(SID, '2026-11-23'); h = m.parse_h10_hist(h10_html(SID, '2026-12-04').decode(), 'Euro')
pts, vs = m.h10_merge(f, h)
ok(vs == {'fred': {'through': '2026-11-23'}, 'h10': {'from': '2026-11-24', 'through': '2026-12-04'}} and pts[-1][0] == '2026-12-04' and pts[:len(f)] == f, 'FRED behind H.10 (any newer H.10 day): H.10 days appended after FRED, FRED values untouched', vs)
f3 = fred_pts(SID, '2026-11-27'); pts3, vs3 = m.h10_merge(f3, h)
ok((dt.date(2026, 12, 4) - dt.date(2026, 11, 27)).days == 7 and 'h10' in vs3 and pts3[-1][0] == '2026-12-04', 'FRED 7 days behind H.10 still uses H.10 (any newer day is enough)', vs3)
f4 = fred_pts(SID, '2026-12-04'); pts4, vs4 = m.h10_merge(f4, h)
ok('h10' not in vs4 and pts4 == f4 and vs4 == {'fred': {'through': '2026-12-04'}}, 'FRED current: FRED only, no h10 in the metadata', vs4)
bad = copy.deepcopy(f); bad = [[d, v * 1.05] for d, v in bad]
try: m.h10_merge(bad, h); ok(False, 'H.10 page that disagrees with FRED on the overlap is rejected')
except ValueError as e: ok('overlap' in str(e), 'H.10 page that disagrees with FRED on the overlap (wrong series/units) is rejected', str(e))
nd = m.parse_h10_hist(h10_html(SID, '2026-12-04', nd=('2026-11-26',)).decode(), 'Euro')
ok(all(d != '2026-11-26' for d, _ in nd) and nd[-1][0] == '2026-12-04', 'ND (no data) days are dropped, not stored as a value')
try: m.parse_h10_hist(h10_html('DEXJPUS', '2026-12-04').decode(), 'Euro'); ok(False, 'a page of another currency is rejected')
except ValueError as e: ok('not the Euro table' in str(e), 'a page of another currency is rejected', str(e))
try: m.parse_h10_hist('<html>moved</html>', 'Euro'); ok(False, 'a moved/empty page is rejected')
except ValueError as e: ok(True, 'a moved/empty page is rejected')

# ---- h10_fx: fetch only when needed, never raises, FRED stays on any H.10 problem
calls = []
def fetch_ok(url): calls.append(url); sid = {v[0]: k for k, v in PAGE.items()}[url.rsplit('_', 1)[1][:2]]; return h10_html(sid, '2026-12-04')
pts, meta = m.h10_fx(SID, fred_pts(SID, '2026-11-23'), fetch_ok)
ok(meta['latest_source'] == 'h10' and meta['value_sources']['h10']['from'] == '2026-11-24' and pts[-1][0] == '2026-12-04' and len(calls) == 1 and calls[0].endswith('dat00_eu.htm'), 'h10_fx: FRED lagging (FRED > 1 day old, H.10 newer) -> latest_source=h10, one fetch of the Fed page', (meta, calls))
calls.clear(); pts, meta = m.h10_fx(SID, fred_pts(SID, '2026-12-07'), fetch_ok)
ok(meta == {'latest_source': 'fred', 'value_sources': {'fred': {'through': '2026-12-07'}}} and not calls, 'h10_fx: FRED newest is 1 day old -> no H.10 fetch', (meta, calls))
calls.clear(); pts, meta = m.h10_fx(SID, fred_pts(SID, '2026-12-08'), fetch_ok)
ok(meta['latest_source'] == 'fred' and not calls, 'h10_fx: FRED newest is today -> no H.10 fetch', (meta, calls))
calls.clear(); pts, meta = m.h10_fx(SID, fred_pts(SID, '2026-12-04'), fetch_ok)
ok(meta['latest_source'] == 'fred' and 'h10' not in meta['value_sources'] and pts[-1][0] == '2026-12-04' and len(calls) == 1, 'h10_fx: FRED > 1 day old but H.10 is not newer -> fetch, stay on FRED', (meta, calls))
def boom(url): raise OSError('timeout')
pts, meta = m.h10_fx(SID, fred_pts(SID, '2026-11-23'), boom)
ok(meta['latest_source'] == 'fred' and 'h10_error' in meta and pts[-1][0] == '2026-11-23', 'h10_fx: H.10 unreachable -> stays on FRED (stale alarm decides), error noted', meta)
m2 = load('2026-12-08'); pts, meta = m2.h10_fx(SID, fred_pts(SID, '2026-11-23'), lambda u: h10_html(SID, '2026-11-23'))
ok(meta['latest_source'] == 'fred' and 'h10' not in meta['value_sources'] and pts[-1][0] == '2026-11-23', 'h10_fx: both sources stopped at the same day -> FRED values, last_date stays 2026-11-23', meta)

# ---- whole fetch_macro.main() with mocks: macro.json carries the source per series
def run_main(today, fred_last, h10_last):
    mm = load(today); d = tempfile.mkdtemp(); mm.OUT = os.path.join(d, 'macro.json')
    def get(url, timeout=45, tries=3, ua=None):
        if 'fredgraph.csv' in url:
            sid = url.split('id=')[1]
            if sid in BASE: rows = fred_pts(sid, fred_last)
            else: rows = [[x, 1.0] for x in days('2026-01-01', today)] if sid not in ('M2SL',) else [['2026-%02d-01' % k, 21000.0 + k] for k in range(1, 11)]
            return ('observation_date,%s\n' % sid + ''.join('%s,%s\n' % (a, b) for a, b in rows)).encode()
        if 'federalreserve.gov/releases/h10' in url:
            sid = {v[0]: k for k, v in PAGE.items()}[url.rsplit('_', 1)[1][:2]]; return h10_html(sid, h10_last)
        raise OSError('offline in test: ' + url)
    mm.get = get; mm.main(); return json.load(open(mm.OUT))
sys.stdout, so = io.StringIO(), sys.stdout
try: lag = run_main('2026-12-08', '2026-11-23', '2026-12-04'); cur = run_main('2026-12-08', '2026-12-04', '2026-12-04'); both = run_main('2026-12-08', '2026-11-23', '2026-11-23'); today_case = run_main('2026-12-07', '2026-11-23', '2026-11-27'); gap5 = run_main('2026-12-04', '2026-11-19', '2026-11-24'); gap7 = run_main('2026-12-04', '2026-11-17', '2026-11-24')
finally: sys.stdout = so
for sid in BASE:
    s = lag['series'][sid]
    ok(s['latest_source'] == 'h10' and s['last_date'] == '2026-12-04' and s['value_sources'] == {'fred': {'through': '2026-11-23'}, 'h10': {'from': '2026-11-24', 'through': '2026-12-04'}} and s['source'].startswith('Fed H.10 from 2026-11-24') and s['points'][-1][0] == '2026-12-04', f'macro.json {sid}: FRED lagging -> h10 days, source=h10, ranges recorded', {k: v for k, v in s.items() if k != 'points'})
    c = cur['series'][sid]; ok(c['latest_source'] == 'fred' and c['source'] == f'FRED {sid}' and 'h10' not in c['value_sources'] and c['last_date'] == '2026-12-04', f'macro.json {sid}: FRED current -> source FRED', {k: v for k, v in c.items() if k != 'points'})
    b = both['series'][sid]; ok(b['latest_source'] == 'fred' and b['last_date'] == '2026-11-23', f'macro.json {sid}: both stale -> FRED, last_date 2026-11-23', {k: v for k, v in b.items() if k != 'points'})
ok(lag['series']['DEXUSEU_MAVG']['source'].startswith('Computed from Fed H.10') and cur['series']['DEXUSEU_MAVG']['source'] == 'Computed from FRED DEXUSEU', 'monthly-average FX names its source too')
ok(lag['series']['DGS10']['source'] == 'FRED DGS10' and 'latest_source' not in lag['series']['DGS10'] and 'latest_source' not in lag['series']['DTWEXBGS'], 'only the 3 FX series are touched (DGS10, DTWEXBGS unchanged)')

# ---- the 14-day alarm is unchanged: fires when BOTH sources stopped, quiet when the H.10 days came in
sys.path.insert(0, os.path.join(ROOT, 'scripts')); sys.path.insert(0, os.path.join(ROOT, '.github/scripts'))
import runs_log as rl, data_age
def alarm(macro_json, today_iso):
    t = dt.datetime.fromisoformat(today_iso + 'T06:00:00+00:00'); now_ms = t.timestamp() * 1000
    mf = {k: v for k, v in rl.macro_fresh(macro_json, now_ms).items() if k.startswith('DEX') and not k.endswith('MAVG')}
    d = {'last_run': today_iso + 'T05:50:00Z', 'runs': [{'feeds': {'BTC oi': {'t': today_iso + 'T04:00:00Z', 'lim_h': 3.0}}}], 'market': {'updated': today_iso + 'T05:30:00Z', 'limit_h': 3},
         'macro': mf, 'macro_checked': {'checked_at': today_iso + 'T00:30:00Z'}, 'etf': {'funds': {'btc': {'last_date': '2026-12-04'}, 'eth': {'last_date': '2026-12-04'}}, 'limit_days': 2}}
    return [b for b in data_age.check(d, t) if 'macro DEX' in b]
ok(len(alarm(both, '2026-12-08')) == 3 and all('14 days' in b for b in alarm(both, '2026-12-08')), 'both sources stopped at 2026-11-23: the stale alarm still fires for all three (14-day limit unchanged)', alarm(both, '2026-12-08'))
ok(alarm(lag, '2026-12-08') == [] and alarm(cur, '2026-12-08') == [], 'H.10 days in (or FRED current): the alarm is quiet')
ok(len(alarm(lag, '2026-12-19')) == 3, 'H.10 itself stops at 2026-12-04: alarm fires again 15 days later', alarm(lag, '2026-12-19'))
ok(json.load(open(os.path.join(ROOT, 'shared/freshness.json')))['h10_days'] == 14, 'shared/freshness.json h10_days is still 14')
H10_DAYS = json.load(open(os.path.join(ROOT, 'shared/freshness.json')))['h10_days']
age_today = (dt.date(2026, 12, 7) - dt.date(2026, 11, 27)).days
for sid in BASE:
    s = today_case['series'][sid]
    ok(s['latest_source'] == 'h10' and s['last_date'] == '2026-11-27' and s['value_sources'] == {'fred': {'through': '2026-11-23'}, 'h10': {'from': '2026-11-24', 'through': '2026-11-27'}}, f"today's case {sid}: FRED last 2026-11-23, H.10 last 2026-11-27, check 2026-12-07 -> source=h10", {k: v for k, v in s.items() if k != 'points'})
ok(age_today == 10 and age_today <= H10_DAYS and alarm(today_case, '2026-12-07') == [], "today's case: last_date 2026-11-27 is 10 days old on 2026-12-07, 14-day alarm and smoke stay green", (age_today, alarm(today_case, '2026-12-07')))
# lasting gap on 2026-12-04: H.10 through 2026-11-24 is 10 days old; FRED 2026-11-19 is 5 calendar days behind, FRED 2026-11-17 is 7 (weekdays both ends)
for label, j, fred_last in (('5 days behind', gap5, '2026-11-19'), ('7 days behind', gap7, '2026-11-17')):
    s = j['series']['DEXUSEU']
    ok(s['latest_source'] == 'h10' and s['last_date'] == '2026-11-24' and s['value_sources']['fred']['through'] == fred_last and alarm(j, '2026-12-04') == [], f'lasting gap: H.10 ~10 days old, FRED {label} still uses H.10; 14-day alarm stays green', {k: v for k, v in s.items() if k != 'points'})
print('FAILS: %d' % len(F)); sys.exit(1 if F else 0)
