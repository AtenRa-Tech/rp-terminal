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

Secrets come from the environment only (`GH_TOKEN`, `HEARTBEAT_URL`, and `X_BEARER_TOKEN` for the fast lane). They are never logged, never put in the heartbeat body, and the token is only sent to `api.github.com`. The Worker has no public URL (`workers_dev = false`, and its HTTP handler returns 404), so nobody can trigger it from outside.

## RP Wire fast lane (supervisor ruling 30 Nov, `src/wire.js`, tested by `tests/twire.js`)

The same Worker runs two X API v2 recent searches. Output goes to KV only (namespace RPT_WIRE, binding `WIRE`); nothing feeds the app or the desk yet. **Do not deploy this until RP provides the X token and OKs the spend.**

| Cron (UTC) | Query | Post share | Requests a day |
|---|---|---|---|
| `*/5 * * * *` | accounts: `from:` swiftcommunity, chainlink, Strategy, saylor, The_DTCC, plus issuers Grayscale, Bitwise, 21shares_us, vaneck_us (not the @vaneck lookalike) and DigitalAssets (Fidelity Digital Assets). Never skips: follows `next_token` in the same run until it reaches `since_id`. | 100 | 288 runs + 10 catch-up pages = 298 |
| `1,16,31,46 * * * *` | keywords: Saylor, Strategy, Fed and issuer words incl. ARK/ARKB, AND bitcoin/BTC/ETF/crypto, verified authors, the five accounts excluded. One page a run; older posts may be skipped. | 200 | 96 |

- Both queries are well under X's 512-character recent-search limit for self-serve access (`tests/twire.js` checks the lengths).
- **since_id:** each query keeps the newest post id it has seen in KV (`wire:state`) and sends it as `since_id`. On the first run there is no backfill: it sends `start_time` = now minus the query's interval, with `max_results=10`. If X refuses an old `since_id` (HTTP 400), the query drops it and starts again from `start_time`.
- **Hard caps per UTC day, split by lane** (team vote 30 Nov, so a busy keyword lane can never use the accounts share): 100 + 200 = 300 billed posts (the sum of `meta.result_count`, because X bills per post returned) and 298 + 96 = 394 requests. The cap is checked *before* each request, so it is never passed. When a lane hits its cap it stops for the rest of the UTC day, writes `wire_halt:<lane>` in KV, dispatches `.github/workflows/wire-halt.yml` (workflow_dispatch only, at most once per UTC day, fails red on purpose) and pings `HEARTBEAT_URL/fail`. The hourly :07 tick keeps reporting "RP Wire fast lane halted today" as a problem until 00:00 UTC. Counters reset at 00:00 UTC.
- **First-week reserve usage:** for 7 UTC days after the first live wire tick, the hourly tick logs `RP Wire reserve <day> UTC: accounts N/100 billed posts, keywords M/200. If usage nears the cap, the issuers move back to the keywords lane first.` It is a read-only line on the Worker run log, not a file under data/. If usage nears the cap, the issuers (Grayscale, Bitwise, 21shares_us, vaneck_us, DigitalAssets) move back to the keywords lane first.
- **Accounts halt at 91, not 100:** X recent search requires `max_results >= 10`, so a request can return up to 10 billed posts. The cap check refuses the next request once 91 posts are already billed, because that page could pass 100. The test expects 91. Open question for the supervisor if the share should be spent all the way to 100 (that would need a code change; X will not accept a smaller last page).
- **Dedupe:** each post is written once to `wire:post:<id>` (7-day TTL). The last 500 ids are kept in the state, so a repeated post is never written twice and there is no KV read per post. No user expansions are requested, because users would be billed separately.
- **Back-off:** there are no retries inside a tick. On a 429 the query waits until `x-rate-limit-reset`. On a 5xx or network error it waits the interval, doubling each time up to 60 minutes. On a 400, 401 or 403 it waits 60 minutes, and a 401 or 403 also raises the red alert (still at most once per UTC day).
- **Secret:** `X_BEARER_TOKEN`. It is only sent to `api.x.com`, and it is never logged or stored. Without it, or without the `WIRE` binding, each wire cron logs one line and does nothing (no fetch, no KV write, no dispatch).
- **Enable (RP with the supervisor, never in the room):** `npx wrangler secret put X_BEARER_TOKEN`, then `npx wrangler deploy`. Each cron prints one JSON line (`wire`, `status`, `billed`, `stored`, `posts_today`, `requests_today`, `skip`/`halted`) with no secrets.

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
