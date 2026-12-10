# RP Terminal

Single-file web app (crypto charts and signals), hosted on GitHub Pages:
https://atenra-tech.github.io/rp-terminal/

## Data files (refreshed by `.github/workflows/data.yml`)

| File | Refresh | Contents |
| --- | --- | --- |
| `data/macro.json` | every 6h | FRED series, euro area / Japan / China M2 from ECB / BOJ / PBoC, computed global M2 in USD |
| `data/etf.json` | every 6h | US spot BTC & ETH ETF daily net flows (US$m) from Farside, total and per fund (tickers mapped from Farside's header row) |
| `data/calendar.json` | static | FOMC / CPI / jobs dates in UTC with sources and verification status |

**FX source (7 Dec 2026).** `DEXUSEU`, `DEXJPUS` and `DEXCHUS` come from FRED. When FRED's newest observation is more than 1 day old, `scripts/fetch_macro.py` checks the Fed's
H.10 historical-rates pages (`federalreserve.gov/releases/h10/hist/dat00_{eu,ja,ch}.htm`); if H.10 has any newer day than FRED, those days are appended and the series records
`latest_source` (`fred` or `h10`) and `value_sources` (`fred.through`, `h10.from`, `h10.through`) in `data/macro.json`. The 14-day stale alarm (`shared/freshness.json` `h10_days`)
is unchanged, so it still fires if both stop. (On 7 Dec 2026 FRED last had 2026-11-23 while H.10 had 23-27 Nov, a 4-day gap that this rule fills.)
Known expiry 2027-03-31: the Fed announced that the Data Download Program preformatted packages are retired on 31 Mar 2027 (DDP pages removed 1 Jul 2027). The fallback does
not use the DDP (its CSV/XML lagged the release itself on 7 Dec), only the H.10 release pages, but we treat that date as when they may move: `tests/tfxh10_expiry.py` fails from
2027-03-01 UTC until someone checks the three pages still serve and parse and bumps `H10_SOURCE_REVIEWED` in `scripts/fetch_macro.py`. If the pages move, the fallback logs a
warning and the series stays on FRED.

Every file has a top-level `updated` (ISO UTC) plus `last_date` per dataset so the app can flag stale data.

Fetch from the Pages origin: `./data/macro.json` (same-origin).
Local-file fallback (CORS `*`): `https://raw.githubusercontent.com/AtenRa-Tech/rp-terminal/main/data/macro.json`.
The app sets `window.RP_DATA_BASE` to pick between the two automatically.

## Post room (POST tab, F7)

The main product: one feed of ready-to-post cards for @RPTIME (RP WIRE refill shape). Cards load from `desk/cards.json`, which for now is
the five 29 Nov samples (`scripts/desk_fixture.py` builds it from the sample-card JSON and copies the final 1080×1350 renders to `desk/img/`;
post text and figures are copied unchanged). Nothing under `data/`.

- Order: topic priority LINK, BTC, macro, other; then score; then recency. Filters by type (LINK first) and status (new, posted, skipped).
- Every card passes `shared/desk-validate.js` before it shows; word rules come from `shared/banned-words.json` (its `desk` section plus the
  shared region, buy/sell and BREAKING rules). A failing card is hidden and listed under "QC failed" with its reasons. Tests: `tests/tdesk.js`.
- "BREAKING:" is allowed only as the first word of angle 1 on a card with `first_hand: true` and a `primary_source_url`, never on a recap.
- Marks (posted / skipped) are kept in `localStorage.rptDesk` until the desk has a database. Open in X only pre-fills; you post it yourself.
- The chart studio and caption builder (charts from live data) stay below the post room in the same tab.
