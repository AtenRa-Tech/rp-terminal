#!/usr/bin/env python3
"""BACKSTOP (supervisor ruling, 7 Dec 2026): the interim exemption for DEXUSEU/DEXJPUS/DEXCHUS (FRED lagging the Fed's H.10; stale = warning, not a failure in the
smoke, the stale alarm and the Worker) must not outlive 2026-12-21 UTC. From that day this test FAILS while the exemption is still in the code, so a lagging source
cannot stay hidden. Fix: land the H.10 fallback PR (fix/fx-h10-fallback), which removes the exemption AND this test. Do not just move the date."""
import datetime as dt, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEADLINE = dt.date(2026, 12, 21)
FILES = ['.github/scripts/data_age.py', 'worker/src/index.js', 'tests/tsmoke.js']
def exempt():
    """the FX_NONBLOCKING_TEMP lists still in the code: {file: [ids]} (empty dict = exemption gone)"""
    out = {}
    for f in FILES:
        m = re.search(r'FX_NONBLOCKING_TEMP\s*=\s*[\[\(]([^\]\)]*)[\]\)]', open(os.path.join(ROOT, f)).read())
        ids = re.findall(r'[\'"](DEX[A-Z]+)[\'"]', m.group(1)) if m else []
        if ids: out[f] = ids
    return out
def verdict(today, found):
    return 'FAIL' if found and today >= DEADLINE else 'ok'
F = []
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {x}"))
    if not c: F.append(n)
found = exempt()
ok(len(found) == 3 and all(sorted(v) == ['DEXCHUS', 'DEXJPUS', 'DEXUSEU'] for v in found.values()) or not found, 'exemption lists are all three series everywhere, or all gone', found)
ok(verdict(dt.date(2026, 12, 20), found) == 'ok' or not found, 'logic: 2026-12-20 passes with the exemption in the code')
ok(verdict(dt.date(2026, 12, 21), {'x': ['DEXUSEU']}) == 'FAIL' and verdict(dt.date(2027, 3, 1), {'x': ['DEXUSEU']}) == 'FAIL', 'logic: from 2026-12-21 it fails while the exemption is in the code')
ok(verdict(dt.date(2027, 3, 1), {}) == 'ok', 'logic: once the exemption is removed it passes on any date')
today = dt.datetime.now(dt.timezone.utc).date()
ok(verdict(today, found) == 'ok', f'real clock {today} UTC is before {DEADLINE} (or the exemption is gone). From {DEADLINE} this fails while FX_NONBLOCKING_TEMP ({", ".join(found)}) is still in the code: land fix/fx-h10-fallback, which removes it and this test', found)
print('FAILS: %d' % len(F)); sys.exit(1 if F else 0)
