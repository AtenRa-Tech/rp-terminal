#!/usr/bin/env python3
"""EXPIRY BACKSTOP for the H.10 fallback (7 Dec 2026). The Fed retires the Data Download Program preformatted packages on 31 Mar 2027 (DDP pages removed 1 Jul 2027).
scripts/fetch_macro.py reads the H.10 historical-rates RELEASE pages, not the DDP, but treats 2027-03-31 as the date they may move (H10_KNOWN_EXPIRY).
From 2027-03-01 UTC this test FAILS until H10_SOURCE_REVIEWED (fetch_macro.py) is on or after 2027-03-01: re-check that
https://www.federalreserve.gov/releases/h10/hist/dat00_{eu,ja,ch}.htm still serve and parse (python3 -c 'import scripts.fetch_macro' + h10_fx), or move the source, then bump the date."""
import datetime as dt, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = []
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {x}"))
    if not c: F.append(n)
src = open(os.path.join(ROOT, 'scripts/fetch_macro.py')).read()
exp = re.search(r'^H10_KNOWN_EXPIRY = "(\d{4}-\d\d-\d\d)"', src, re.M); rev = re.search(r'^H10_SOURCE_REVIEWED = "(\d{4}-\d\d-\d\d)"', src, re.M)
ok(bool(exp and rev), 'fetch_macro.py declares H10_KNOWN_EXPIRY and H10_SOURCE_REVIEWED')
EXPIRY = dt.date.fromisoformat(exp.group(1)); REVIEWED = dt.date.fromisoformat(rev.group(1)); WARN_FROM = dt.date(2027, 3, 1)
ok(EXPIRY == dt.date(2027, 3, 31), 'known expiry is 2027-03-31 (the Fed DDP preformatted retirement)', EXPIRY)
def stale(today): return today >= WARN_FROM and REVIEWED < WARN_FROM
ok(not stale(dt.date(2027, 2, 28)) and stale(dt.date(2027, 3, 1)) and stale(dt.date(2027, 4, 1)), 'logic: passes up to 2027-02-28, fails from 2027-03-01 while the source is unreviewed')
today = dt.datetime.now(dt.timezone.utc).date()
ok(not stale(today), f'{today} UTC: H.10 hist pages reviewed {REVIEWED}; from {WARN_FROM} this fails until they are re-checked (expiry {EXPIRY}). Check the pages, then bump H10_SOURCE_REVIEWED', (today, REVIEWED))
print('FAILS: %d' % len(F)); sys.exit(1 if F else 0)
