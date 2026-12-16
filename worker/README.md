# RP Terminal refresh timer (Cloudflare Worker)

GitHub drops many of `data.yml`'s scheduled runs. This Worker is an outside timer that starts **Refresh data** only when there is something new to fetch. GitHub's own crons (:17, :47, 00:20 UTC, Thu 21:00) stay on as the backup.

The code is plain JavaScript with no npm dependencies. `tests/tworker.js` tests it with a mocked fetch and no network; it runs in `tests/run-all.sh` and in CI.

## What one tick does (cron `7 * * * *`, hourly at :07 UTC)

1. It reads the live `data/derivs.json`, `data/_runs.json`, `data/macro.json` and `data/etf.json`, each with `?v=<now>` so no cache is involved.
2. It decides whether a refresh has anything to fetch:
   - **Derivatives are past 3h old.** It takes every asset's `latest.oi_t` and `latest.basis_t` (the fields `runs_log.py` and `data_age.py` use) and looks at the oldest one. An OKX hour is stored once it is 2h settled, so just past 3h a new settled hour is out. C4: exactly 3.0h is still fresh (not dispatched); 3.01h is stale. The comparison uses the unrounded age, and display rounding never pulls a just-under value up to 3h or a just-over value down into it.
   - **The daily batch is due.** It uses the same rule as `refresh_slot.py batch_due()`, which `data.yml` uses for its own catch-up. The batch is due when the older of `macro.json` `checked_at` and `etf.json` `checked_at` is before the most recent 00:20 UTC slot. If `checked_at` is missing on an old file, it falls back to `updated`. It never reads `light_checked_at`. If either file is unreadable, the batch counts as due.
   - **A held-back ETF row never makes the batch due, and a light re-fetch never makes the batch look done.** Only the full batch (`fetch_etf.py` with no flag) writes `checked_at`, including when nothing changed except the timestamps (for example the newest row is still `pending: true`, waiting on a fund). The hourly light re-fetch (`fetch_etf.py --light`) writes only `light_checked_at` and never touches `checked_at`. ETF freshness itself still comes only from each fund's last complete day, never from either check-time field.
   - If neither is true, it does nothing on GitHub at all, not even an API read.
3. When there is something to fetch, it asks the GitHub API about `data.yml`:
   - It skips if any run is `queued`, `in_progress`, `waiting`, `requested` or `pending`.
   - It skips if a `workflow_dispatch` run was created in the last 55 minutes. Together with the hourly tick, this is the one-dispatch-an-hour cap, and it also counts dispatches that someone or something else started.
   - Otherwise it sends **one** `workflow_dispatch` on `main` with `inputs.full = "true"` when the batch is due and `"false"` otherwise. There are no retries.
   - **Batch back-off (supervisor):** `data.yml` titles a full=true dispatch run "Refresh data (full)" (`run-name`). A completed run with that title created today (UTC), while the batch is still due, counts as a failed attempt. After 3 failed attempts in a UTC day, full=true is only sent again once the newest attempt is 6h old. While it is backed off, a stale-derivatives refresh still goes with full=false, nothing goes if derivatives are fresh, and the heartbeat reports `/fail` ("daily batch failed 3 times today").
4. Heartbeat (optional `HEARTBEAT_URL`, for healthchecks.io):
   - On a clean tick it pings `<url>`.
   - It pings `<url>/fail` with the reasons when any feed is past its shared limit. These are the same checks as `data_age.py` and the stale alarm: each feed's `lim_h` from `_runs.json` (OI and basis 5h, funding 12h), market `limit_h` (3h), any macro series with `ok: false`, the macro fetch older than 26h, and `last_run` older than 90 minutes.
   - It also pings `/fail` when the timer itself is broken: a live file is unreadable, the GitHub API refuses (for example an expired token), the dispatch is refused, or `GH_TOKEN` is missing.
   - If the Worker stops ticking at all, healthchecks.io alerts on the silence.

Limits that are not written into `_runs.json` live in `src/limits.js`. `tests/tworker.js` fails if they drift from `data_age.py` or `refresh_slot.py`, and it checks the JavaScript stale check and batch rule against the Python versions on the same inputs.

Secrets come from the environment only (`GH_TOKEN`, `HEARTBEAT_URL`). They are never logged, never put in the heartbeat body, and the token is only sent to `api.github.com`. The Worker has no public URL (`workers_dev = false`, and its HTTP handler returns 404), so nobody can trigger it from outside.

## Free Wire: official sources into KV (cron `*/5 * * * *`, `src/freewire.js`)

Added 10 Dec on the supervisor's ruling: a free version first; the paid X token (PR #55) stays optional. Every 5 minutes the Worker reads **primary sources only** and stores new items in the existing KV namespace RPT_WIRE (binding `WIRE`). The app does not read them yet. Since 16 Dec there is one public read, GET /freewire (and /freewire/); every other path still answers 404, and POST answers 405.

**Supervisor conditions (16 Dec)**

- **Writes only when the stored set changes:** one KV read per tick and at most one write, only when the stored blob changed: a new item, an expired item removed, a stored item that fails validation removed, or one-time bookkeeping (the first look at an undated source, which has to be remembered so later posts are not treated as part of the backlog forever, and an old DTCC release remembered so its article is not fetched on every poll). An unchanged poll writes nothing.
- **Public reads through the edge cache for about 60 s:** GET /freewire looks in caches.default first. A hit is returned without touching KV. A miss reads freewire:items once and stores the JSON response in the edge cache with cache-control: public, max-age=60, s-maxage=60. Query strings are ignored for the cache key, so they cannot force KV reads. CORS allows the site origin only (`access-control-allow-origin: https://atenra-tech.github.io`, with `vary: Origin`). Note: workers_dev = false and preview_urls = false stay as they are, so the route is only reachable once the Worker has a route or custom domain, or workers.dev is turned on. That is a deploy decision, not part of this PR.
- **Validator before every write:** validateItem checks every item before each KV write: non-empty id, title (at most 500 characters) and source, a known source_id, an https URL, a valid published time not more than a day in the future, a valid first_seen, topic in link/btc/macro/other, precision in time/date/seen, primary: true, and boolean breaking_ok. Failing items are rejected (dropped, listed in rejected in the tick log). A stored item that fails is removed with one clean-up write. The public read also serves only items that pass.

**Post tab read (GET /desk, 16 Dec):** serves the RPT_WIRE value at key desk:refills as stored, either {refills:[...]} or a single refill, which is the shape the Post tab's window.RP_DESK_KV read expects (#60). Same edge cache and 60 s TTL as /freewire, same CORS origin (https://atenra-tech.github.io). It never writes. If the key is missing or not a refill set it answers 404 {"refills":[]}, and the Post tab falls back to desk/cards.json. Nothing in this Worker writes desk:refills. window.RP_DESK_KV in index.html stays empty (live read off); switching it on needs the supervisor's OK in a separate change. Like /freewire, the route is reachable only once the Worker has a public URL (workers_dev and preview_urls are off).

**Sources (every URL was fetched and parsed on 10 Dec 2026)**

| Source | URL | How often |
| --- | --- | --- |
| SEC EDGAR new S-1 filings (crypto-relevant only) | `https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=S-1&count=100&output=atom` | 5 min |
| SEC EDGAR new 8-A12B listings (crypto-relevant only) | `...getcurrent&type=8-A12B&count=100&output=atom` | 5 min |
| Strategy 8-Ks (CIK 1050446) | `...getcompany&CIK=0001050446&type=8-K&count=10&output=atom` | 5 min |
| Grayscale Chainlink Trust (CIK 1852025), Bitwise Chainlink ETF (CIK 2082889) | `...getcompany&CIK=<cik>&count=10&output=atom` | 5 min |
| iShares / Fidelity / Grayscale / Bitwise / Ark 21Shares / VanEck bitcoin trusts, iShares Ethereum Trust | the same per-CIK feed (CIKs 1980994, 1852317, 1588489, 1763415, 1869699, 1838028, 2000638) | 10 min, alternating ticks |
| Chainlink newsroom | `https://chain.link/press-releases` (page; no RSS exists) | 10 min |
| Chainlink blog | `https://chain.link/blog` (page; `blog.chain.link/rss/` serves HTML, not a feed) | 15 min |
| DTCC press releases | `https://www.dtcc.com/press-releases` (latest-release badge) plus that article's page for its date | 15 min |
| Federal Reserve monetary policy | `https://www.federalreserve.gov/feeds/press_monetary.xml` | 5 min |
| SEC press releases (crypto-relevant only) | `https://www.sec.gov/news/pressreleases.rss` | 15 min |

**Dropped:** Swift (`swift.com` answers 403 "site off-line" to every automated request, with or without a browser User-Agent, and offers no RSS) and a DTCC press-release RSS (DTCC's feed list only offers "important notices", 1 MB of operational notices). Both can be added once a reachable URL exists: one entry in `SOURCES`.

**SEC User-Agent:** EDGAR returns 403 "undeclared automated tool" unless the User-Agent carries a name and a contact it accepts; `RP Terminal rpx@local` is rejected (checked), `RP Terminal rpx@rpterminal.example` is accepted. The value is `EDGAR_UA` in `wrangler.toml`. **Replace it with a real contact address before deploying.** SEC requests are sent one at a time, at least 150 ms apart (under 10 a second).

**What is stored** (one KV key, `freewire:items`, a JSON object): `items[]` newest first, each with `id`, `title`, `source` (name), `source_id`, `url` (the primary page), `published` (UTC), `precision` (`time`, `date` for date-only pages, `seen` when the source gives no date and the first-seen time stands in), `topic` (`link` first, then `btc`, then `macro`, else `other`), `first_seen`, `primary` (always true) and `breaking_ok`; plus `seen[]` (ids already handled, so expired items cannot return), `sources{}` and a write counter. Items are kept 7 days, at most 400.

**BREAKING eligibility** (`breaking_ok`): only items read straight from these sources, and only while fresh: timed items published at most 120 minutes before we first saw them, date-only items dated today (UTC), undated items on their first sight after the baseline. The first look at an undated source (Chainlink blog list) only remembers what is on the page; nothing is stored, so old posts are never stamped new.

**KV budget (free plan: 1,000 writes and 100,000 reads a day):** one read per tick (288 a day); **one write per tick, and only when the stored set changed** (new item, expired item removed, or an undated source seen for the first time). All new items of a tick go into one write. An unchanged poll writes nothing (`tests/tfreewire.js` proves it). Worst case, a new item on every single tick: 288 writes a day. A source's old backlog (items older than 7 days) is never stored or remembered, so first contact with a source costs no write. A lone clean-up write for expired items happens at most once a day.

**Free-plan limits:** at most 40 subrequests per run (hard counter; the plan allows 50), at most 14 in the heaviest tick (11 source fetches, 1 DTCC article page, 1 KV read, 1 KV write); KV calls are counted too. Big HTML pages are read only up to a byte limit and the streams cancelled, and the three heavy pages never share a tick all together, to stay inside 10 ms of CPU. Cron triggers: this Worker now uses 2 of the account's 5 free triggers.

**Overlap with PR #55 (`wire.js`, the paid X lane):** both use the `WIRE` binding and namespace; keys differ (`freewire:items` here, `wire:*` there) so nothing collides. #55 also edits `crons` and `tests/tworker.js`'s cron assertion; whichever merges second needs a trivial conflict fix (union of the cron lists; `*/5` is the same trigger and `scheduled()` must then run both lanes). #55 writes `wire:state` every run, so its writes plus this lane's must be added when budgeting the 1,000 a day.

## Setup (RP, about 15 minutes; never paste keys in the room)

1. **Cloudflare account:** sign up for the free plan at dash.cloudflare.com. Cron Triggers are included.
2. **GitHub fine-grained token:** go to github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
   - Resource owner: **AtenRa-Tech**. Repository access: **Only select repositories → rp-terminal**.
   - Repository permissions: **Actions: Read and write**. Metadata: Read-only is added automatically. Nothing else.
   - Expiration: **90 days**. Set a reminder, because when it expires the heartbeat goes to `/fail` with "HTTP 401".
   - If the org requires approval for fine-grained tokens, approve it under AtenRa-Tech → Settings → Personal access tokens → Pending requests.
   - The supervisor's plan prefers creating the token on a separate bot account that has access to the repo.
3. **Heartbeat (optional but recommended):** at healthchecks.io create a check with period **1 hour** and grace **20 minutes**, and copy its ping URL (`https://hc-ping.com/<uuid>`). Add an email or other notification to the check.
4. **Deploy** from a computer with Node 20+:
   ```
   cd worker
   npx wrangler login                     # opens Cloudflare in the browser
   npx wrangler secret put GH_TOKEN       # paste the token when asked (it is not echoed)
   npx wrangler secret put HEARTBEAT_URL  # paste the healthchecks ping URL
   npx wrangler deploy
   ```
   You can set the secrets the same way in the Cloudflare dashboard instead: Workers & Pages → rpt-refresh-timer → Settings → Variables and Secrets → type **Secret**.
5. **Check it:** run `npx wrangler tail`, or open the dashboard → the Worker → Logs. The next :07 tick prints one JSON line with `reason`, `dispatched`, `skip` and `problems`, and no secrets.

To stop the timer, delete the Worker or remove the cron trigger in the dashboard. GitHub's crons keep running either way.
