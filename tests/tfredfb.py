#!/usr/bin/env python3
"""19 Dec 2026: FRED 403 / timeout -> official free fallbacks in scripts/fetch_macro.py. No network: every fetch is a mock.
Checks: short FRED timeout with one attempt and no retry on a timeout; one retry only on 403/429; each fallback parser reads the
official page/CSV/JSON shape in the FRED units; the merge keeps stored history, appends only newer fallback days, and rejects a
fallback that disagrees with the stored values on recent shared days; a whole main() run with FRED refusing every series ends with
failed=[] and fallback values, and with the fallback failing too the previous copy is kept and listed in failed."""
import copy, datetime as dt, importlib.util, io, json, os, sys, tempfile, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = []
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {x}"))
    if not c: F.append(n)
def load():
    spec = importlib.util.spec_from_file_location('fetch_macro_fb', os.path.join(ROOT, 'scripts/fetch_macro.py')); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    m.time.sleep = lambda s: None; return m

# ---- FRED request policy
m = load()
ok(m.FRED_TIMEOUT_S <= 8, 'FRED timeout is short (<= 8 s)', m.FRED_TIMEOUT_S)
calls = []
def timeout_get(url, timeout=45, tries=3, ua=None, headers=None):
    calls.append((timeout, tries)); raise TimeoutError('The read operation timed out')
m.get = timeout_get
try: m.fred('T10Y2Y'); ok(False, 'timeout raises')
except TimeoutError: ok(calls == [(m.FRED_TIMEOUT_S, 1)], 'FRED timeout: one attempt with the short timeout, no retry', calls)
calls.clear(); n403 = [0]
def get403(url, timeout=45, tries=3, ua=None, headers=None):
    calls.append((timeout, tries)); n403[0] += 1
    if n403[0] == 1: raise urllib.error.HTTPError(url, 403, 'Forbidden', {}, None)
    return b'observation_date,T10Y2Y\n2026-12-17,0.18\n2026-12-18,0.17\n'
m.get = get403
pts = m.fred('T10Y2Y')
ok(pts == [['2026-12-17', 0.18], ['2026-12-18', 0.17]] and len(calls) == 2 and all(c == (m.FRED_TIMEOUT_S, 1) for c in calls), 'FRED 403: exactly one retry, then the CSV is used', (pts, calls))
calls.clear()
def get500(url, timeout=45, tries=3, ua=None, headers=None):
    calls.append((timeout, tries)); raise urllib.error.HTTPError(url, 500, 'err', {}, None)
m.get = get500
try: m.fred('T10Y2Y')
except urllib.error.HTTPError: pass
ok(len(calls) == 1, 'FRED 500: no extra retry', calls)

# ---- parsers
m = load()
tsy = 'Date,"1 Mo","2 Yr","10 Yr","30 Yr"\n12/18/2026,4.31,4.81,4.98,5.37\n12/17/2026,4.31,4.81,4.99,5.38\n' + ''.join('01/%02d/2026,4.3,4.80,4.90,5.3\n' % d for d in range(2, 22))
tsy25 = 'Date,"1 Mo","2 Yr","10 Yr","30 Yr"\n12/31/2025,3.74,3.47,4.18,4.84\n'
real = 'Date,"5 YR","10 YR","30 YR"\n12/18/2026,2.69,2.84,3.22\n12/17/2026,2.71,2.86,3.24\n' + ''.join('01/%02d/2026,2.6,2.80,3.2\n' % d for d in range(2, 22))
def tsy_fetch(url):
    if 'real' in url: return real.encode()
    return (tsy if '/2026/' in url else tsy25).encode()
t = m.fb_treasury('T10Y2Y', tsy_fetch); d10 = m.fb_treasury('DGS10', tsy_fetch); rr = m.fb_treasury('DFII10', tsy_fetch)
ok([x for x in t if x[0] in ('2025-12-31', '2026-12-17', '2026-12-18')] == [['2025-12-31', 0.71], ['2026-12-17', 0.18], ['2026-12-18', 0.17]] and t == sorted(t), 'Treasury CSV: T10Y2Y = 10 Yr - 2 Yr, two years, ascending', t)
ok(d10[-1] == ['2026-12-18', 4.98] and [x for x in rr if x[0] >= '2026-12-17'] == [['2026-12-17', 2.86], ['2026-12-18', 2.84]], 'Treasury CSV: DGS10 and DFII10 (real yield curve 10 YR)', (d10, rr))

m.NOW = dt.datetime(2026, 12, 19, 9, 0, tzinfo=dt.timezone.utc)
cnbc = {"barData": {"priceBars": [{"close": "7000.0000", "tradeTime": "20260102000000"}, {"close": "7000.0000", "tradeTime": "20260105000000"}, {"close": "7000.0000", "tradeTime": "20260106000000"}, {"close": "7000.0000", "tradeTime": "20260107000000"}, {"close": "7000.0000", "tradeTime": "20260108000000"}, {"close": "7000.0000", "tradeTime": "20260109000000"}, {"close": "7000.0000", "tradeTime": "20260112000000"}, {"close": "7000.0000", "tradeTime": "20260113000000"}, {"close": "7000.0000", "tradeTime": "20260114000000"}, {"close": "7000.0000", "tradeTime": "20260115000000"}, {"close": "7000.0000", "tradeTime": "20260116000000"}, {"close": "7000.0000", "tradeTime": "20260119000000"}, {"close": "7000.0000", "tradeTime": "20260120000000"}, {"close": "7000.0000", "tradeTime": "20260121000000"}, {"close": "7000.0000", "tradeTime": "20260122000000"}, {"close": "7000.0000", "tradeTime": "20260123000000"}, {"close": "7000.0000", "tradeTime": "20260126000000"}, {"close": "7000.0000", "tradeTime": "20260127000000"}, {"close": "7000.0000", "tradeTime": "20260128000000"}, {"close": "7000.0000", "tradeTime": "20260129000000"}, {"close": "7000.0000", "tradeTime": "20260130000000"}, {"close": "7000.0000", "tradeTime": "20260202000000"}, {"close": "7000.0000", "tradeTime": "20260203000000"}, {"close": "7000.0000", "tradeTime": "20260204000000"}, {"close": "7000.0000", "tradeTime": "20260205000000"}, {"close": "7196.6000", "tradeTime": "20261217000000"}, {"close": "7301.3300", "tradeTime": "20261218000000"}]}}
sp = m.fb_cnbc_spx(fetch=lambda u: json.dumps(cnbc).encode())
ok(sp[-2:] == [['2026-12-17', 7196.6], ['2026-12-18', 7301.33]], 'CNBC .SPX: closed sessions kept, rounded to 2 decimals', sp)
m.NOW = dt.datetime(2026, 12, 18, 18, 0, tzinfo=dt.timezone.utc)  # 13:00 New York, session still open
sp2 = m.fb_cnbc_spx(fetch=lambda u: json.dumps(cnbc).encode())
ok(sp2[-1] == ['2026-12-17', 7196.6] and ['2026-12-18', 7301.33] not in sp2, 'CNBC .SPX: today\'s bar dropped while the NYSE session is open (not a close)', sp2)
m.NOW = dt.datetime(2026, 12, 18, 21, 45, tzinfo=dt.timezone.utc)  # 16:45 New York
ok(m.fb_cnbc_spx(fetch=lambda u: json.dumps(cnbc).encode())[-1][0] == '2026-12-18', 'CNBC .SPX: today\'s bar kept after the close')

ny = {"repo": {"operations": [{"operationDate": "2026-01-02", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-05", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-06", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-07", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-08", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-09", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-12", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-13", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-14", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-15", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-16", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-19", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-20", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-21", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-22", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-23", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-26", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-27", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-28", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-29", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-01-30", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-02-02", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-02-03", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-02-04", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-02-05", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000}, {"operationDate": "2026-12-18", "operationType": "Reverse Repo", "totalAmtAccepted": 468000000},
                             {"operationDate": "2026-05-13", "operationType": "Reverse Repo", "totalAmtAccepted": 110000000},
                             {"operationDate": "2026-05-13", "operationType": "Reverse Repo", "totalAmtAccepted": 3609000000}]}}
rp = m.fb_nyfed_rrp(fetch=lambda u: json.dumps(ny).encode())
ok(rp[-2:] == [['2026-05-13', 3.719], ['2026-12-18', 0.468]], 'NY Fed RRP: totalAmtAccepted / 1e9, same-day operations summed, billions', rp)

def h10_page(word, rows):
    body = ''.join('<tr><th id="r1" headers="a1">%s </th><td headers="a2">  %s </td></tr>' % r for r in rows)
    return ('<table class="pubtables" title="Historical Rates for the %s"><thead><th>Date</th><th>Rate</th></thead>%s</table>' % (word, body)).encode()
days = [(dt.date(2020, 1, 1) + dt.timedelta(days=i)) for i in range(2600)]
days = [d for d in days if d.weekday() < 5]
broad = h10_page('x', [(d.strftime('%d-%b-%y').lstrip('0').upper(), '%.4f' % (120 + i / 1000)) for i, d in enumerate(days)]).replace(b'Historical Rates for the x', b'Broad Dollar Index')
bp = m.fb_broad(fetch=lambda u: broad)
ok(len(bp) == len(days) and bp[0][0] == days[0].isoformat() and bp[-1][1] == round(120 + (len(days) - 1) / 1000, 4), 'H.10 broad dollar index page parsed', (len(bp), bp[:1], bp[-1:]))

h41 = '''<table><tr><th>Reserve Bank credit</th><th colspan="3">Averages of daily figures</th><th>Wednesday Dec 16, 2026</th></tr>
<tr><td>Week ended Dec 16, 2026</td></tr><tr><td>U.S. Treasury, General Account</td><td>849,676</td><td>- 17,843</td><td>+ 16,583</td><td>924,399</td></tr></table>
<table><tr><th>Assets</th><th>Eliminations from consolidation</th><th>Wednesday Dec 16, 2026</th></tr><tr><td>Total assets</td><td>(0)</td><td>6,749,679</td><td>+ 6,572</td></tr></table>'''
h = m.parse_h41(h41)
ok(h == {'WTREGEN': [['2026-12-16', 849676.0]], 'WDTGAL': [['2026-12-16', 924399.0]], 'WALCL': [['2026-12-16', 6749679.0]]}, 'H.4.1: TGA week average, TGA Wednesday level, total assets Wednesday level', h)

h6 = '''<table><tr><th>Date</th><th colspan="3">Seasonally adjusted</th><th>Not seasonally adjusted</th></tr><tr><th>M1</th><th>M2</th></tr>
<tr><td>Sept. 2026</td><td>20,061.7</td><td>23,414.3</td><td>2,483.0</td><td>20,010.1</td><td>23,340.0</td></tr>
<tr><td>Oct. 2026</td><td>20,166.9</td><td>23,532.8</td><td>2,486.2</td><td>20,111.9</td><td>23,459.7</td></tr>
<tr><td>June 2025</td><td>18,726.2</td><td>21,916.1</td></tr><tr><td>July 2025</td><td>1</td><td>2</td></tr><tr><td>Aug. 2025</td><td>1</td><td>2</td></tr><tr><td>Nov. 2025</td><td>1</td><td>2</td></tr></table>'''
ok(m.parse_h6(h6)[-2:] == [['2026-09-01', 23414.3], ['2026-10-01', 23532.8]], 'H.6 Table 1: M2 seasonally adjusted, billions', m.parse_h6(h6))

# ---- merge
prev = [['2026-12-%02d' % d, float(d)] for d in (14, 15, 16, 17)]
mg, info = m.merge_fallback('DGS10', prev, [['2026-12-15', 15.0], ['2026-12-16', 16.0], ['2026-12-17', 17.0], ['2026-12-18', 18.0]])
ok(mg == prev + [['2026-12-18', 18.0]] and info == {'shared_days': 3, 'new_days': 1}, 'merge: stored history kept, only newer fallback days appended', (mg, info))
try: m.merge_fallback('DGS10', prev, [['2026-12-16', 16.5], ['2026-12-18', 18.0]]); ok(False, 'disagreeing fallback rejected')
except ValueError as e: ok('disagrees' in str(e), 'merge: fallback disagreeing with stored values on a recent shared day is rejected', str(e))
old_prev = [['2019-11-19', 26.726]] + prev
mg2, _ = m.merge_fallback('RRPONTSYD', old_prev, [['2019-11-19', 26.797], ['2026-12-16', 16.0], ['2026-12-17', 17.0]])
ok(mg2 == old_prev, 'merge: an old disagreement outside the last 45 days does not block the fallback, and old history is not rewritten', mg2)
try: m.merge_fallback('DGS10', prev, [['2025-01-02', 1.0]]); ok(False, 'no recent shared day rejected')
except ValueError as e: ok('no shared day' in str(e), 'merge: fallback with no shared day in the last 45 days is rejected', str(e))

# ---- whole main()
def run(prev_macro, fb_ok):
    mm = load(); d = tempfile.mkdtemp(); mm.OUT = os.path.join(d, 'macro.json')
    json.dump(prev_macro, open(mm.OUT, 'w'))
    def get(url, timeout=45, tries=3, ua=None, headers=None):
        if 'fredgraph.csv' in url: raise urllib.error.HTTPError(url, 403, 'Forbidden', {}, None)
        raise OSError('offline in test: ' + url)
    mm.get = get
    def fb(sid, fetch=None):
        if not fb_ok: raise OSError('fallback down')
        p = prev_macro['series'][sid]['points']
        return [list(x) for x in p[-60:]]
    mm.fallback = fb
    so, sys.stdout, se, sys.stderr = sys.stdout, io.StringIO(), sys.stderr, io.StringIO()
    try: mm.main()
    finally: sys.stdout, sys.stderr = so, se
    return json.load(open(mm.OUT))
prev_macro = json.load(open(os.path.join(ROOT, 'data', 'macro.json')))
prev_macro['failed'] = []
good = run(copy.deepcopy(prev_macro), True)
fred_ids = list(load().FRED)
ok([x for x in good['failed'] if x['id'] in fred_ids] == [] and all(good['series'][s]['last_date'] == prev_macro['series'][s]['last_date'] and not good['series'][s].get('stale_copy') for s in fred_ids),
   'main(): FRED 403 on every series, fallbacks OK -> failed=[], every series refreshed from its fallback', good['failed'])
ok(all(good['series'][s].get('latest_source') in ('fallback', 'h10') for s in fred_ids), 'main(): fallback series record latest_source and the FRED error', {s: good['series'][s].get('latest_source') for s in fred_ids})
bad = run(copy.deepcopy(prev_macro), False)
ok(sorted(x['id'] for x in bad['failed'] if x['id'] in fred_ids) == sorted(fred_ids) and all(bad['series'][s].get('stale_copy') and bad['series'][s]['points'] == prev_macro['series'][s]['points'] for s in fred_ids),
   'main(): FRED 403 and fallback down -> previous copy kept and series listed in failed (metadata kept)', [x['id'] for x in bad['failed']])
print('FAILS: %d' % len(F)); sys.exit(1 if F else 0)
