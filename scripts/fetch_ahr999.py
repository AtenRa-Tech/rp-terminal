#!/usr/bin/env python3
"""Build data/ahr999.json for the AHR999 chart (stdlib only, no keys). Specs locked by CRYPTO GOD, 17 Dec 2026.

  AHR999 = (price / dca200) * (price / growth)
  dca200 = geometric mean of the last 200 daily UTC closes (today included)
  growth = 10^(5.84 * log10(days since 2009-01-03) - 17.01)

Data
  Baseline : scripts/ahr999_baseline.json, blockchain.info charts/market-price daily closes, 2010-08-17 to 2026-12-08, no gaps.
             blockchain.info dates each point D with the price at D 00:00 UTC (the close of D-1). The baseline file is ALREADY
             shifted back one day to close dates (checked against CRYPTO GOD's ahr999_daily.csv: same-date prices match), so it
             is used as stored. shift_blockchain() is the one-day shift, kept for raw blockchain.info points.
  Append   : Coinbase Exchange BTC-USD daily candles fill every day after the baseline end, finished candles only. A candle for
             UTC day D closes at D+1 00:00 UTC and is used only from D+1 00:10 UTC; the open candle is never stored.
  Checks   : a close <= 0 is rejected; a close that moves more than 40% from the previous close is kept only if Binance
             (data-api.binance.vision BTCUSDT 1d) agrees within 2%; a missing day stops the append there (nothing is guessed).

Output data/ahr999.json: schema, source, method, last_ok, last_close_date, bands [0.45, 1.2], and parallel arrays t (UTC day
start, seconds), price, dca200, ahr. Rewritten only when the series changed; if Coinbase fails and a previous file reaches
further than the baseline, the previous file stays.
"""
import datetime as dt, json, math, os, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASELINE = os.path.join(ROOT, "scripts", "ahr999_baseline.json")
OUT = os.path.join(ROOT, "data", "ahr999.json")
UA = "rp-terminal-data/1.0 (+https://github.com/AtenRa-Tech/rp-terminal)"
GENESIS = dt.date(2009, 1, 3)
CB_URL = "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start={s}&end={e}"
BN_URL = "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime={s}"
SETTLE = dt.timedelta(minutes=10)
JUMP = 0.40
SOURCE = "blockchain.info market-price (baseline, shifted -1d) + Coinbase BTC-USD 1d close (append)"

def get(url, timeout=40, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa
            last = e
            time.sleep(2 * (i + 1) * (3 if getattr(e, "code", None) == 429 else 1))
    raise last

def shift_blockchain(values):
    """Raw blockchain.info points [{x: unix seconds, y: price}] -> {close date: price}. Point dated D = close of D-1."""
    out = {}
    for p in values or []:
        try:
            x, y = float(p["x"]), float(p["y"])
        except Exception:  # noqa
            continue
        if y > 0 and math.isfinite(y):
            d = dt.datetime.fromtimestamp(x, dt.timezone.utc).date() - dt.timedelta(days=1)
            out[d] = y
    return out

def load_baseline(path=BASELINE):
    b = json.load(open(path, encoding="utf-8"))
    s = {dt.date.fromisoformat(d): float(v) for d, v in b["closes"]}
    ds = sorted(s)
    for a, c in zip(ds, ds[1:]):
        if (c - a).days != 1:
            raise RuntimeError(f"baseline gap between {a} and {c}")
    if any(v <= 0 for v in s.values()):
        raise RuntimeError("baseline has a non-positive close")
    return s

def last_finished_day(now):
    """Latest UTC day whose daily candle has closed and settled (00:10 UTC after the close)."""
    midnight = dt.datetime.combine(now.date(), dt.time(), dt.timezone.utc)
    d = now.date() - dt.timedelta(days=1)
    if now < midnight + SETTLE:
        d -= dt.timedelta(days=1)
    return d

def coinbase(start, end):
    rows = {}
    s = dt.datetime.combine(start, dt.time(), dt.timezone.utc)
    stop = dt.datetime.combine(end + dt.timedelta(days=1), dt.time(), dt.timezone.utc)
    while s < stop:
        e = min(s + dt.timedelta(days=300), stop)
        r = get(CB_URL.format(s=s.strftime("%Y-%m-%dT%H:%M:%SZ"), e=e.strftime("%Y-%m-%dT%H:%M:%SZ")))
        if not isinstance(r, list):
            raise RuntimeError("Coinbase candles: unexpected answer")
        for k in r:
            rows[dt.datetime.fromtimestamp(int(k[0]), dt.timezone.utc).date()] = float(k[4])
        s = e
        time.sleep(0.25)
    return rows

def binance(start):
    try:
        r = get(BN_URL.format(s=int(dt.datetime.combine(start, dt.time(), dt.timezone.utc).timestamp() * 1000)), tries=2)
        return {dt.datetime.fromtimestamp(int(k[0]) / 1000, dt.timezone.utc).date(): float(k[4]) for k in r}
    except Exception:  # noqa
        return {}

def append(series, cb, last_day, bn=None):
    """Append finished Coinbase closes for every day after the series end, up to last_day. Returns (series, notes)."""
    notes, bn_rows = [], None
    d = max(series) + dt.timedelta(days=1)
    prev = series[max(series)]
    while d <= last_day:
        v = cb.get(d)
        if v is None:
            notes.append(f"{d}: no Coinbase close, append stopped")
            break
        if not (v > 0 and math.isfinite(v)):
            notes.append(f"{d}: non-positive Coinbase close, append stopped")
            break
        if abs(v / prev - 1) > JUMP:
            if bn_rows is None:
                bn_rows = (bn or binance)(d)
            b = bn_rows.get(d)
            if not b or abs(v / b - 1) > 0.02:
                notes.append(f"{d}: Coinbase close {v} moves more than 40% and Binance does not confirm, append stopped")
                break
            notes.append(f"{d}: move over 40% confirmed by Binance")
        series[d] = v
        prev = v
        d += dt.timedelta(days=1)
    return series, notes

def growth(d):
    return 10 ** (5.84 * math.log10((d - GENESIS).days) - 17.01)

def compute(series):
    ds = sorted(series)
    logs = [math.log(series[d]) for d in ds]
    out = {"t": [], "price": [], "dca200": [], "ahr": []}
    for i in range(199, len(ds)):
        p = series[ds[i]]
        dca = math.exp(sum(logs[i - 199:i + 1]) / 200)
        a = (p / dca) * (p / growth(ds[i]))
        out["t"].append(int(dt.datetime.combine(ds[i], dt.time(), dt.timezone.utc).timestamp()))
        out["price"].append(round(p, 2))
        out["dca200"].append(round(dca, 2))
        out["ahr"].append(round(a, 4))
    return out

def main(now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    prev = None
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT, encoding="utf-8"))
        except Exception:  # noqa
            prev = None
    series = load_baseline()
    base_end = max(series)
    last_day = last_finished_day(now)
    notes, cb_ok = [], True
    if last_day > base_end:
        try:
            cb = coinbase(base_end - dt.timedelta(days=5), last_day)
            # overlap check against the baseline (informational, logged)
            ov = sorted(abs(cb[d] / series[d] - 1) * 100 for d in cb if d in series)
            if ov:
                notes.append(f"overlap median diff {ov[len(ov) // 2]:.4f}% over {len(ov)} days")
            series, n2 = append(series, cb, last_day)
            notes += n2
        except Exception as e:  # noqa
            cb_ok = False
            notes.append(f"Coinbase failed: {e}")
    end = max(series)
    if not cb_ok and prev and prev.get("t") and prev["t"][-1] > int(dt.datetime.combine(end, dt.time(), dt.timezone.utc).timestamp()):
        print("ahr999: Coinbase failed; previous data/ahr999.json kept. " + "; ".join(notes))
        return 0
    res = compute(series)
    if prev and all(prev.get(k) == res[k] for k in ("t", "price", "dca200", "ahr")):
        print(f"ahr999: unchanged (last close {end}). " + "; ".join(notes))
        return 0
    out = {
        "schema": 1,
        "source": SOURCE,
        "method": "geometric",
        "last_ok": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "last_close_date": end.isoformat(),
        "bands": [0.45, 1.2],
        **res,
    }
    if notes:
        out["notes"] = notes
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False, allow_nan=False))
    os.replace(tmp, OUT)
    print(f"ahr999: wrote {len(res['t'])} rows, last close {end}, ahr {res['ahr'][-1]}. " + "; ".join(notes))
    return 0

if __name__ == "__main__":
    sys.exit(main())
