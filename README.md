<h1 align="center">Crawl Ledger 🕷️</h1>

<p align="center">See which <b>bots and scrapers</b> are eating your bandwidth, and get the <b>rules to stop them</b>. Your log never leaves the browser 🔒</p>

<div align="center">

[![Live at crawl-ledger.boogles.dev](https://img.shields.io/badge/Live-crawl--ledger.boogles.dev-2F5BEA?style=for-the-badge)](https://crawl-ledger.boogles.dev)
[![Pull requests welcome](https://img.shields.io/badge/PRs-welcome-1a7f37?style=for-the-badge&logo=github&logoColor=white)](https://github.com/apneduniya/crawl-ledger/pulls)
[![Cloudflare Pages](https://img.shields.io/badge/Cloudflare-Pages-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](wrangler.toml)
[![JavaScript](https://img.shields.io/badge/JavaScript-no_build_step-111114?style=for-the-badge&logo=javascript&logoColor=F7DF1E)](public/js)
[![MIT licence](https://img.shields.io/badge/Licence-MIT-E8590C?style=for-the-badge)](LICENSE)

</div>

<p align="center">
  <a href="https://crawl-ledger.boogles.dev"><img src=".github/assets/site.webp" alt="Scrolling through a Crawl Ledger audit: totals, traffic per day, then every client ranked by bandwidth" width="1000"></a>
</p>

<p align="center"><i>The live site, reading its built-in log of a fictional 3D-model library. One scraper took more than every human visitor combined.</i></p>

## 🎥 DEMO

**👉 [crawl-ledger.boogles.dev](https://crawl-ledger.boogles.dev)**. It opens on a sample log, so there's nothing to set up.

| Who came, day by day | What to do about each one |
|---|---|
| [![Traffic per day, split by type of visitor](.github/assets/traffic.webp)](https://crawl-ledger.boogles.dev) | [![Every client with its bandwidth, robots.txt record and suggested action](.github/assets/clients.webp)](https://crawl-ledger.boogles.dev) |

## 📙 Features

- 📂 **Reads the log you already have**: Apache, nginx, Caddy, Traefik or Cloudflare, plain or `.gz`.
- 🏷️ **Names the visitors**: search engines, AI crawlers, SEO tools, scripts, and scrapers dressed up as browsers.
- 🎭 **Catches impostors**: something calling itself Googlebot from the wrong address is marked unverified.
- 🤖 **Checks robots.txt**: paste yours and see who ignored it.
- 🧱 **Writes the rules**: robots.txt, nginx, Apache, Caddy and Cloudflare, plus how much bandwidth they would have saved.
- 🔗 **Shareable report**: saves totals only. No raw lines, no visitor IPs, gone after 180 days.
- 💻 **Works from the server too**:

```bash
curl --data-binary @access.log "https://crawl-ledger.boogles.dev/api/analyze?format=text"
```

## 🧠 How it works

```mermaid
flowchart LR
    A[Your access log] --> B[Parse in the browser]
    B --> C[Group by bot or network]
    C --> D[Check robots.txt, IPs and behaviour]
    D --> E[Block, rate-limit or allow]
    E --> F[Rules for 5 servers]
    E --> G[Optional share link]
```

One file, [`public/js/analyzer.js`](public/js/analyzer.js), does all the analysis. The same code runs in the browser, in Node and in the API. Every rule, route and limit is in the [technical reference](docs/REFERENCE.md).

> 💡 With the command above, the log is sent to the server, analysed in memory and thrown away. On the website it isn't sent at all.

## 🚀 Quick Start

**You need:** Node.js. No packages to install.

```bash
git clone https://github.com/apneduniya/crawl-ledger.git
cd crawl-ledger
npx wrangler pages dev --kv KV --binding HASH_SALT=any-long-random-text
```

Run the tests:

```bash
node test/analyzer.test.js
node test/functions.test.mjs
```

## 🗂 Project layout

| Path | What's inside |
|---|---|
| [`public`](public) | The site and the analyser |
| [`functions`](functions) | The API and shared report pages (Cloudflare Pages Functions) |
| [`test`](test) | Tests for the analyser and every API route |
| [`docs`](docs/REFERENCE.md) | The full reference |

## 🛣 Roadmap

- 🔎 Check bot addresses live, not against a saved list
- 📈 Compare two reports over time
- 🛎️ A small agent that watches the log and warns you about new heavy visitors
- 🧾 More formats: IIS, AWS and Fastly

## 🤗 Contributing

1. Fork the repository.
2. Create a new branch: `git checkout -b feature-name`.
3. Make your changes, and run both test files.
4. Push your branch: `git push origin feature-name`.
5. Create a pull request.

## 🧾 License

[MIT](LICENSE).

<p align="center">Made with ❤️ by <a href="https://thatsmeadarsh.com">Adarsh Gupta</a></p>
