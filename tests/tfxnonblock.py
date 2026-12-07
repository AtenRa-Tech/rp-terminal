#!/usr/bin/env python3
"""7 Dec TEMPORARY interim (remove with the H.10 fallback PR): DEXUSEU/DEXJPUS/DEXCHUS past their limit warn but do not fail the stale alarm,
the Worker heartbeat or the smoke; every other series (incl. DTWEXBGS) still fails; _runs.json still marks them ok:false so the app keeps the stale label."""
import copy, json, os, re, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = []; T = tempfile.mkdtemp()
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {x}"))
    if not c: F.append(n)
NOW = '2026-12-07T05:30:00Z'
BASE = {'last_run': '2026-12-07T05:10:00Z', 'runs': [{'feeds': {'BTC oi': {'t': '2026-12-07T04:00:00Z', 'lim_h': 3.0}}}],
        'market': {'updated': '2026-12-07T05:00:00Z', 'limit_h': 3}, 'macro_checked': {'checked_at': '2026-12-07T00:30:00Z'},
        'etf': {'funds': {'btc': {'last_date': '2026-12-04'}, 'eth': {'last_date': '2026-12-04'}}, 'limit_days': 2},
        'macro': {'DGS10': {'ok': True}, 'DEXUSEU': {'ok': False, 'last_date': '2026-11-23', 'limit': '14 days (daily)'},
                  'DEXJPUS': {'ok': False, 'last_date': '2026-11-23', 'limit': '14 days (daily)'}, 'DEXCHUS': {'ok': False, 'last_date': '2026-11-23', 'limit': '14 days (daily)'}}}
def run(d):
    p = os.path.join(T, 'r.json'); json.dump(d, open(p, 'w'))
    r = subprocess.run([sys.executable, os.path.join(ROOT, '.github/scripts/data_age.py'), p, '--now', NOW], capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr
rc, o = run(BASE)
ok(rc == 0 and all(f'macro {s}: past its limit' in o and '::warning' in o for s in ('DEXUSEU', 'DEXJPUS', 'DEXCHUS')) and 'TEMPORARILY non-blocking' in o, 'alarm: the 3 stale FX series warn (visible line) and do not fail', (rc, o))
ok('::error' not in o and 'PASS' in o, 'alarm: no ::error line when only the 3 FX series are stale', o)
for sid in ('DTWEXBGS', 'M2SL', 'DGS10'):
    X = copy.deepcopy(BASE); X['macro'][sid] = {'ok': False, 'limit': 'x'}
    rc, o = run(X); ok(rc == 1 and f'macro {sid}' in o, f'alarm: stale {sid} still fails', o)
X = copy.deepcopy(BASE); X['macro']['M2SL'] = {'ok': False, 'limit': '100 days (monthly)'}
rc, o = run(X); ok(rc == 1 and re.search(r'::error[^\n]*macro M2SL', o) and not re.search(r'::error[^\n]*DEXUSEU', o), 'alarm: FX stale next to a real failure never appears in the ::error list', o)
X = copy.deepcopy(BASE); X['macro_checked']['checked_at'] = '2026-12-05T00:00:00Z'
rc, o = run(X); ok(rc == 1 and 'macro fetch' in o, 'alarm: macro fetch itself stopped still fails', o)
# Worker + smoke twins
js = r"""
import('%s/worker/src/index.js').then(W=>{const R=JSON.parse(process.argv[1]);const w=[];const bad=W.staleProblems(R,Date.parse('%s'),w);
const S=require('%s/tests/tsmoke.js');const v=(id,a)=>S.fxVerdict(id,a);console.log(JSON.stringify({bad,w,wl:W.FX_NONBLOCKING_TEMP,sl:S.FX_NONBLOCKING_TEMP,sv:[v('DEXUSEU',14.2),v('DEXJPUS',30),v('DEXCHUS',15),v('DEXUSEU',14),v('DTWEXBGS',14.2),v('DEXUSEU',3),v('DTWEXBGS',3)]}))})""" % (ROOT, NOW, ROOT)
r = subprocess.run(['node', '-e', js, json.dumps(BASE)], capture_output=True, text=True, cwd=ROOT)
try: j = json.loads(r.stdout.strip().splitlines()[-1])
except Exception: j = {}; print(r.stdout, r.stderr)
sys.path.insert(0, os.path.join(ROOT, '.github/scripts')); import data_age
ok(j.get('bad') == [] or (j.get('bad') is not None and not any('macro DEX' in b for b in j['bad'])), 'worker: staleProblems has no FX problem', j)
ok(len(j.get('w', [])) == 3, 'worker: the 3 FX series are returned as warnings', j)
ok(sorted(j.get('wl', [])) == sorted(j.get('sl', [])) == sorted(data_age.FX_NONBLOCKING_TEMP) == ['DEXCHUS', 'DEXJPUS', 'DEXUSEU'], 'data_age.py, worker and tsmoke carry the same 3 temporary series', j)
sm = open(os.path.join(ROOT, 'tests/tsmoke.js')).read()
ok(j.get('sv') == ['warn', 'warn', 'warn', 'ok', 'fail', 'ok', 'ok'], 'smoke verdict: stale DEXUSEU/DEXJPUS/DEXCHUS = warn (smoke passes), stale DTWEXBGS = fail, fresh = ok', j.get('sv'))
ok('fxVerdict(id,age(id))' in sm and "v==='warn'" in sm and 'TEMPORARILY non-blocking' in sm, 'smoke: the macro file check uses fxVerdict (WARN line, no ok(false))')
ok('"DTWEXBGS"' not in json.dumps(j.get('wl')) and 'DTWEXBGS' not in j.get('wl', []), 'DTWEXBGS is not in the temporary list')
# runs_log still marks the series not ok (the app stale label stays honest)
sys.path.insert(0, os.path.join(ROOT, 'scripts')); import runs_log as rl; from datetime import datetime as D
t = D.fromisoformat('2026-12-07T05:30:00+00:00').timestamp() * 1000
M = {'updated': '2026-12-07T00:30:00Z', 'checked_at': '2026-12-07T00:30:00Z', 'series': {'DEXUSEU': {'freq': 'Daily', 'last_date': '2026-11-23', 'points': [['2026-11-23', 1.08]]}}}
ok(rl.macro_fresh(M, t)['DEXUSEU']['ok'] is False, 'runs_log: DEXUSEU 14+ days old stays ok:false (app shows stale)')
print('FAILS: %d' % len(F)); sys.exit(1 if F else 0)
