# Crawl Ledger

A crawler audit dashboard for small content sites. Load your web server's access log and Crawl Ledger shows which bots, scrapers and scripts are downloading your site and how much bandwidth each one took. It then writes robots.txt, nginx, Apache, Caddy and Cloudflare rules to block or rate-limit them.

It was prompted by reports of a single crawler pulling well over 100 GB of 3D models from a small hobby site. Small sites usually can't see that happening until the hosting bill arrives.

Open `public/index.html` in a browser. There's no build step and no server, and nothing is fetched from the network.

## What it does

1. **Load a log.** You can use the built-in sample, upload a file (plain or `.gz`, streamed so large files work), or paste lines. It reads Apache/nginx combined and common log formats, plus JSON lines from Caddy, Traefik, nginx JSON and Cloudflare Logpush. If you paste your robots.txt, it also checks whether each bot followed it.
2. **Summary tiles.** These show total bandwidth, the share that went to bots, the biggest single consumer and the number of requests that ignored robots.txt.
3. **Traffic per day.** A stacked bar chart breaks each day down into nine traffic types, by bandwidth or by request count. It has hover and keyboard tooltips, and a table view.
4. **Client table.** Every client is ranked by bandwidth. You can sort it, filter by type, search by name or network, and export to CSV. Select a client to see its daily chart, top paths, networks, status codes, the user agents it sent, and why it got its suggested action.
5. **Rules.** Choose a policy: *Balanced*, *No AI* or *Bandwidth only*. You can change any client's action in the table and set the rate limit. You then get configs for five stacks, plus an estimate of how many bytes the rules would have saved over the period in the log.

## How it works

All the logic is in `public/js/analyzer.js`. It's pure functions, and the same file runs in the browser and in node.

- **Classification.** Each user agent is matched against about 80 known agents: search engines, AI training crawlers, AI assistants, SEO tools, link previewers, HTTP libraries, monitors and feed readers. Other self-declared bots are listed under the name they give.
- **Disguised scrapers.** Browser traffic is grouped by network (/24 for IPv4, /48 for IPv6). A network gets flagged as "Browser-like client" if it pulls far more data than typical visitors, skips page assets, mostly downloads large files, or requests pages much faster than the 95th-percentile human network.
- **Spoof check.** Googlebot, bingbot and GPTBot are checked against a static snapshot of their published IP ranges. Requests from outside those ranges are listed separately as "(unverified IP)" and handled with IP rules, so the real crawler is never blocked.
- **robots.txt.** Rules are evaluated per RFC 9309: the longest match wins, Allow wins ties, and `*` and `$` are supported. Violations are counted from each client's path list, so editing robots.txt updates the results immediately without re-reading the log.
- **Savings estimate.** A blocked client saves everything except its robots.txt fetches. For a rate-limited client, the tool replays its per-minute request counts against the limit.
- **Suggested rate limit.** This is twice the 95th-percentile peak requests per minute of human networks, clamped to 10–120.

Text from the log only reaches the page through `textContent`. Tokens taken from unknown user agents are reduced to `[A-Za-z0-9._-]` before they go into generated configs.

## What's simulated

- **No server.** Everything runs in the browser tab, and the log never leaves the device.
- **Sample data.** The sample is 14 days (about 72k requests, 200 GB) for *Polyshelf*, a fictional 3D-model library. It's produced by a seeded generator in `public/js/sample.js`. IPs come from reserved and documentation ranges. Crawler behaviour is staged to show each feature and does not describe how any real company's crawler behaves.
- **IP verification.** This uses a built-in snapshot of published ranges, not live reverse-DNS or the vendors' JSON range files.
- **Savings.** These assume the rules had been in place for the whole log period.

## Tests

```
node test/analyzer.test.js          # 12 unit tests: parsing, classification, robots.txt, rules, sample invariants
# Headless smoke test (needs playwright-core and a Chromium binary):
PLAYWRIGHT_CORE=/path/to/playwright-core CHROME=/path/to/chrome node test/browser-check.js /tmp
```

The browser check loads the page in desktop/light and phone/dark viewports, exercises the tooltip, policy switch, format tabs, per-client override, detail dialog and paste flow, and fails on any JS error.

## Next steps

- Live verification: reverse-DNS checks and fetching the vendors' published IP range files, via a small server or a Cloudflare Worker.
- An agent that runs on the server and tails the log: nightly summaries plus alerts when a new client passes a bandwidth threshold.
- Compare periods ("ClaudeBot doubled this week") and alert on sudden spikes.
- Parse more formats: IIS, AWS ALB/CloudFront, Fastly, and custom nginx `log_format` strings.
- Move parsing into a Web Worker so multi-GB logs don't block the page.
- Keep the signature list up to date from a maintained source, such as the ai.robots.txt project.
- Recommend responses besides 403: tarpits, serving a lightweight version to bots, or pointing them to a licensing page.
