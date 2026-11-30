# RP Terminal

Single-file web app (crypto charts and signals), hosted on GitHub Pages:
https://atenra-tech.github.io/rp-terminal/

## Data files (refreshed by `.github/workflows/data.yml`)

| File | Refresh | Contents |
| --- | --- | --- |
| `data/macro.json` | every 6h | FRED series, euro area / Japan / China M2 from ECB / BOJ / PBoC, computed global M2 in USD |
| `data/etf.json` | every 6h | US spot BTC & ETH ETF daily net flows (US$m) from Farside, total and per fund (tickers mapped from Farside's header row) |
| `data/calendar.json` | static | FOMC / CPI / jobs dates in UTC with sources and verification status |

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
