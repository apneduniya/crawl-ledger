# Crawl Ledger: technical reference

A crawler audit dashboard for small content sites. Load your web server's access log and Crawl Ledger shows which bots, scrapers and scripts are downloading your site and how much bandwidth each one took. It then writes robots.txt, nginx, Apache, Caddy and Cloudflare rules to block or rate-limit them, and gives you a link to share the audit.

It was prompted by reports of a single crawler pulling well over 100 GB of 3D models from a small hobby site. Small sites usually can't see that happening until the hosting bill arrives.

It's a Cloudflare Pages app. Logs are analysed in the browser, so nothing is uploaded. Pages Functions add saved, shareable reports (stored in KV) and a curl-friendly API for sending a log straight from the server.

## What it does

1. **Load a log.** You can use the built-in sample, upload a file (plain or `.gz`, streamed so large files work), or paste lines. It reads Apache/nginx combined and common log formats, plus JSON lines from Caddy, Traefik, nginx JSON and Cloudflare Logpush. If you paste your robots.txt, it also checks whether each bot followed it.
2. **Summary tiles.** These show total bandwidth, the share that went to bots, the biggest single consumer and the number of requests that ignored robots.txt.
3. **Traffic per day.** A stacked bar chart breaks each day down into nine traffic types, by bandwidth or by request count. It has hover and keyboard tooltips, and a table view.
4. **Client table.** Every client is ranked by bandwidth. You can sort it, filter by type, search by name or network, and export to CSV. Select a client to see its daily chart, top paths, networks, status codes, the user agents it sent, and why it got its suggested action.
5. **Rules.** Choose a policy: *Balanced*, *No AI* or *Bandwidth only*. You can change any client's action in the table and set the rate limit. You then get configs for five stacks, plus an estimate of how many bytes the rules would have saved over the period in the log.
6. **Save and share.** "Save & get link" stores an aggregated snapshot and returns an unguessable `/r/<id>` link. The browser that saved it keeps an edit token in localStorage, so it can update the policy, rate limit and per-client actions, or delete the report. Others who open the link can try different policies locally without changing the saved report. The home page lists reports saved from this browser.
7. **From the server.** `curl --data-binary @access.log "https://crawl-ledger.boogles.dev/api/analyze?format=text"` prints the audit in the terminal. Add `save=1` to get a share link.

## How it works

All the analysis logic is in `public/js/analyzer.js`. It's pure functions, and the same file runs in the browser, in node, and inside the Pages Functions.

- **Classification.** Each user agent is matched against about 80 known agents: search engines, AI training crawlers, AI assistants, SEO tools, link previewers, HTTP libraries, monitors and feed readers. Other self-declared bots are listed under the name they give.
- **Disguised scrapers.** Browser traffic is grouped by network (/24 for IPv4, /48 for IPv6). A network gets flagged as "Browser-like client" if it pulls far more data than typical visitors, skips page assets, mostly downloads large files, or requests pages much faster than the 95th-percentile human network.
- **Spoof check.** Googlebot, bingbot and GPTBot are checked against a static snapshot of their published IP ranges. Requests from outside those ranges are listed separately as "(unverified IP)" and handled with IP rules, so the real crawler is never blocked.
- **robots.txt.** Rules are evaluated per RFC 9309: the longest match wins, Allow wins ties, and `*` and `$` are supported.
- **Savings estimate.** A blocked client saves everything except its robots.txt fetches. For a rate-limited client, the tool replays its per-minute request counts against the limit.
- **Suggested rate limit.** This is twice the 95th-percentile peak requests per minute of human networks, clamped to 10–120.

Text from the log only reaches the page through `textContent`. Tokens taken from unknown user agents are reduced to `[A-Za-z0-9._-]` before they go into generated configs. Saved report data is embedded in `/r/:id` as escaped JSON and validated again on load.

## Routes

| Route | Purpose |
|---|---|
| `GET /` | The analyser (static). Runs on the sample at first load. |
| `GET /about/` | How it works, privacy, API docs. |
| `GET /r/:id` | The dashboard with a saved report embedded in the HTML (`<script type="application/json" id="report-data">`). Returns 404 with a not-found state for unknown ids. |
| `POST /api/reports` | JSON `{ snapshot, settings }`. Validates and saves, returning `201 { id, url, editToken, created }`. |
| `GET /api/reports/:id` | The saved report (without the token hash). |
| `PUT /api/reports/:id` | `Authorization: Bearer <editToken>`. Updates `title`, `policy`, `rateLimit` and `overrides`. |
| `DELETE /api/reports/:id` | `Authorization: Bearer <editToken>`. Deletes the report. |
| `POST /api/analyze` | Raw log body (plain or gzip, ≤32 MB, ≤150k lines). Query: `policy`, `rate`, `save=1`, `title`, `format=json` or `text`. Returns totals, ranked clients with actions and reasons, savings and all five rule sets. |

Errors are JSON `{ "error": "..." }` with 400 (validation), 403 (wrong token), 404, 405, 413 (too large), 429 (rate limited) or 503 (storage missing).

## Data model (KV)

- `report:<id>` → `{ id, created, updated, settings, snapshot, tokenHash }`, expiring after 180 days.
  - `id` is 10 random characters from a 57-character alphabet. `tokenHash` is the SHA-256 of a 32-character edit token, which only the creator ever sees.
  - `settings` is `{ title, policy, rateLimit, robotsTxt, overrides: { clientKey: action }, source }`.
  - `snapshot` comes from `CrawlLedger.toSnapshot(result)`: per-client totals, daily rows, up to 25 top paths with query strings stripped, bot network prefixes (/24, /48), up to 4 user agents, and a histogram of requests per minute. It has no raw lines, no individual IPs and no human visitor networks. `fromSnapshot` rebuilds a result-shaped object, so the dashboard and rule builder run unchanged. The tests check that rules built from a snapshot are byte-identical to those built from the full log.
- `rl:<bucket>:<hour>:<hash>` → per-IP counters (30 saves and 60 analyses per hour). IPs are hashed with `HASH_SALT`.

## What's simulated

- **Server use is minimal.** Analysis in the dashboard runs in the browser. The server only stores reports you save, and `/api/analyze` processes a posted log in memory and then discards it.
- **Sample data.** The sample is 14 days (about 72k requests, 200 GB) for *Polyshelf*, a fictional 3D-model library. It's produced by a seeded generator in `public/js/sample.js`. IPs come from reserved and documentation ranges. Crawler behaviour is staged to show each feature and does not describe how any real company's crawler behaves.
- **IP verification.** This uses a built-in snapshot of published ranges, not live reverse-DNS or the vendors' JSON range files.
- **Savings.** These assume the rules had been in place for the whole log period.
- **API CPU.** `/api/analyze` takes roughly 20 µs of CPU per line. Large logs need the Workers Paid CPU allowance; on the free plan, send a few thousand lines or use the browser.

## Run locally

```
infisical run --path=/crawl-ledger -- npx wrangler pages dev --kv KV
```

Env comes from Infisical (folder `/crawl-ledger`). The only variable is `HASH_SALT`; see `.env.example`. Without a KV binding the dashboard still works, but saving returns a clear 503.

## Tests

```
node test/analyzer.test.js       # 14 tests: parsing, classification, robots.txt, rules, snapshot round-trip and validation
node test/functions.test.mjs     # 11 tests: every API route and /r/:id against an in-memory KV
```

## Next steps

- Live verification: reverse-DNS checks and fetching the vendors' published IP range files.
- An agent that runs on the server, tails the log and posts a nightly snapshot to the API, with alerts when a new client passes a bandwidth threshold.
- Compare saved reports over time ("ClaudeBot doubled this week").
- Parse more formats: IIS, AWS ALB/CloudFront, Fastly, and custom nginx `log_format` strings.
- Move parsing into a Web Worker so multi-GB logs don't block the page.
- Keep the signature list up to date from a maintained source, such as the ai.robots.txt project.
