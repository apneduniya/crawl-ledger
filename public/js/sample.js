/* Sample data: 14 days of access logs for "Polyshelf", a fictional free 3D-model library.
   Deterministic (seeded), so every visitor sees the same numbers. All traffic is invented;
   bot behaviour here illustrates patterns and does not describe how any real crawler behaves.
   Client IPs use carrier-grade NAT (100.64.0.0/10) and documentation ranges (192.0.2.0/24,
   198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32), so no real visitor is represented. */
(function (root) {
  'use strict';

  const SAMPLE_ROBOTS = [
    '# Polyshelf robots.txt',
    'User-agent: *',
    'Disallow: /download/',
    'Disallow: /search',
    '',
    'User-agent: GPTBot',
    'Disallow: /',
    '',
    'Sitemap: https://polyshelf.example/sitemap.xml',
  ].join('\n');

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function generate(opts) {
    const rnd = mulberry32((opts && opts.seed) || 20261027);
    const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const pickOne = arr => arr[Math.floor(rnd() * arr.length)];
    const normal = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

    const START = Date.UTC(2026, 9, 13); // 13 Oct 2026, 14 days through 26 Oct
    const DAYS = 14, DAY = 86400000;

    // Catalogue
    const ADJ = ['low-poly', 'rigged', 'stylised', 'scanned', 'modular', 'weathered', 'tiny', 'retro', 'hand-painted', 'sci-fi', 'medieval', 'cosy'];
    const NOUN = ['fox', 'lantern', 'oak-desk', 'robot-arm', 'castle-gate', 'teapot', 'bicycle', 'cactus', 'drone', 'armchair', 'shipwreck', 'mushroom', 'street-lamp', 'owl', 'cargo-van', 'bonsai'];
    const models = [];
    for (const a of ADJ) for (const n of NOUN) if (rnd() < 0.95) models.push({ slug: `${a}-${n}`, size: Math.round(Math.min(220e6, Math.max(3e6, Math.exp(Math.log(28e6) + 0.75 * normal())))), page: int(38e3, 62e3), thumb: int(30e3, 180e3) });
    const TAGS = ['animals', 'furniture', 'vehicles', 'nature', 'architecture', 'props', 'characters', 'game-ready'];

    const events = [];
    const push = (t, ip, ua, method, path, status, bytes, ref) => events.push([t, ip, ua, method, path, status, bytes, ref || '-']);

    // Diurnal weighting for human traffic (busiest mid-afternoon UTC)
    const hourW = Array.from({ length: 24 }, (_, h) => 0.35 + Math.pow(Math.sin(Math.PI * ((h + 3) % 24) / 24), 2));
    const hourSum = hourW.reduce((a, b) => a + b, 0);
    const randomHour = () => { let x = rnd() * hourSum; for (let h = 0; h < 24; h++) { x -= hourW[h]; if (x <= 0) return h; } return 23; };
    const tAt = (d, h) => START + d * DAY + h * 3600000 + Math.floor(rnd() * 3600000);
    const tUniform = d => START + d * DAY + Math.floor(rnd() * DAY);

    const BROWSERS = [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
    ];
    const REFS = ['-', '-', 'https://www.google.com/', 'https://duckduckgo.com/', 'https://www.bing.com/', 'https://forum.example/t/free-props-thread', 'https://polyshelf.example/'];
    const humanIp = () => rnd() < 0.3
      ? `2001:db8:${int(1, 0xfff).toString(16)}:${int(0, 0xffff).toString(16)}::${int(1, 0xffff).toString(16)}`
      : `100.${int(64, 127)}.${int(0, 255)}.${int(1, 254)}`;

    // --- Human visitors -------------------------------------------------------
    for (let d = 0; d < DAYS; d++) {
      const weekend = [5, 6].indexOf(new Date(START + d * DAY).getUTCDay()) >= 0;
      const visits = Math.round((weekend ? 105 : 140) * (0.9 + rnd() * 0.25));
      for (let v = 0; v < visits; v++) {
        const ip = humanIp(), ua = pickOne(BROWSERS);
        let t = tAt(d, randomHour());
        const landing = rnd() < 0.7 ? pickOne(models) : null;
        const firstPath = landing ? `/models/${landing.slug}` : rnd() < 0.5 ? '/' : `/tags/${pickOne(TAGS)}`;
        push(t, ip, ua, 'GET', firstPath, 200, landing ? landing.page : int(30e3, 45e3), pickOne(REFS));
        const cached = rnd() < 0.25;
        push(t += 400, ip, ua, 'GET', '/static/app.css', cached ? 304 : 200, cached ? 0 : 28412, 'https://polyshelf.example' + firstPath);
        push(t += 120, ip, ua, 'GET', '/static/app.js', cached ? 304 : 200, cached ? 0 : 141877, 'https://polyshelf.example' + firstPath);
        const pages = [landing || pickOne(models)];
        for (let k = int(0, 3); k > 0; k--) pages.push(pickOne(models));
        pages.forEach((m, i) => {
          if (i > 0) push(t += int(8e3, 90e3), ip, ua, 'GET', `/models/${m.slug}`, 200, m.page, 'https://polyshelf.example/');
          for (let th = int(3, 6); th > 0; th--) { const o = pickOne(models); push(t += int(50, 400), ip, ua, 'GET', `/thumbs/${o.slug}.webp`, 200, o.thumb, 'https://polyshelf.example/models/' + m.slug); }
        });
        if (rnd() < 0.08) push(t += int(5e3, 30e3), ip, ua, 'GET', `/search?q=${pickOne(NOUN)}`, 200, int(18e3, 26e3), 'https://polyshelf.example/');
        if (rnd() < 0.2) {
          const m = pages[pages.length - 1];
          const partial = rnd() < 0.12;
          push(t += int(10e3, 60e3), ip, ua, 'GET', `/download/${m.slug}.zip`, partial ? 206 : 200, partial ? Math.round(m.size * rnd()) : m.size, 'https://polyshelf.example/models/' + m.slug);
        }
      }
    }

    // --- Helpers for crawler sessions ----------------------------------------
    function crawl(cfg) {
      for (let d = cfg.from || 0; d <= (cfg.to === undefined ? DAYS - 1 : cfg.to); d++) {
        const n = Math.round(cfg.perDay * (0.8 + rnd() * 0.4));
        for (let i = 0; i < n; i++) {
          const t = tUniform(d), ip = typeof cfg.ip === 'function' ? cfg.ip() : cfg.ip;
          const ua = cfg.ua;
          const x = rnd();
          if (x < (cfg.robots || 0)) { push(t, ip, ua, 'GET', '/robots.txt', 200, 212); continue; }
          if (x < (cfg.robots || 0) + (cfg.downloads || 0)) { const m = pickOne(models); push(t, ip, ua, 'GET', `/download/${m.slug}.zip`, 200, m.size); continue; }
          if (x < (cfg.robots || 0) + (cfg.downloads || 0) + (cfg.thumbs || 0)) { const m = pickOne(models); push(t, ip, ua, 'GET', `/thumbs/${m.slug}.webp`, 200, m.thumb); continue; }
          if (cfg.notFound && rnd() < cfg.notFound) { push(t, ip, ua, 'GET', `/models/${pickOne(ADJ)}-${pickOne(NOUN)}-v${int(2, 4)}`, 404, 612); continue; }
          const y = rnd();
          if (y < 0.08) push(t, ip, ua, 'GET', '/sitemap.xml', 200, 64230);
          else if (y < 0.18) push(t, ip, ua, 'GET', `/tags/${pickOne(TAGS)}?page=${int(1, 9)}`, 200, int(30e3, 45e3));
          else if (cfg.search && y < 0.26) push(t, ip, ua, 'GET', `/search?q=${pickOne(ADJ)}+${pickOne(NOUN)}`, 200, int(18e3, 26e3));
          else { const m = pickOne(models); push(t, ip, ua, 'GET', `/models/${m.slug}`, 200, m.page); }
        }
      }
    }
    const v4 = (a, b, c) => () => `${a}.${b}.${c}.${int(1, 254)}`;

    // Search engines (verified ranges)
    crawl({ ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', ip: v4(66, 249, 66), perDay: 170, robots: 0.015, thumbs: 0.25 });
    crawl({ ua: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', ip: v4(157, 55, 39), perDay: 85, robots: 0.02, thumbs: 0.1 });
    crawl({ ua: 'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)', ip: '20.191.45.212', perDay: 12, robots: 0.08 });
    crawl({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)', ip: v4(17, 241, 75), perDay: 25, robots: 0.04 });

    // A client claiming to be Googlebot from outside Google's ranges, pulling disallowed downloads
    crawl({ ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', ip: () => `198.51.100.${int(20, 27)}`, perDay: 140, downloads: 0.45, from: 5, to: 8 });

    // AI training crawlers
    crawl({ ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)', ip: v4(20, 171, 206), perDay: 4, robots: 1 });
    crawl({ ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', ip: v4(216, 73, 216), perDay: 140, robots: 0.02, thumbs: 0.05 });
    crawl({ ua: 'CCBot/2.0 (https://commoncrawl.org/faq/)', ip: v4(18, 97, 14), perDay: 650, robots: 0.004, thumbs: 0.2, from: 1, to: 4 });
    crawl({ ua: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)', ip: () => `47.128.${int(16, 63)}.${int(1, 254)}`, perDay: 520, robots: 0.004, downloads: 0.24, thumbs: 0.2, from: 3 });
    crawl({ ua: 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)', ip: v4(57, 141, 0), perDay: 180, robots: 0.01, thumbs: 0.3 });
    crawl({ ua: 'Mozilla/5.0 (compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36', ip: v4(52, 70, 240), perDay: 95, robots: 0.02 });

    // AI assistants and AI search
    crawl({ ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', ip: v4(23, 98, 142), perDay: 14 });
    crawl({ ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot', ip: v4(20, 42, 10), perDay: 30, robots: 0.05 });
    crawl({ ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', ip: v4(44, 221, 181), perDay: 38, robots: 0.04 });

    // SEO tools
    crawl({ ua: 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)', ip: v4(54, 36, 148), perDay: 420, robots: 0.01, notFound: 0.12 });
    crawl({ ua: 'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)', ip: v4(185, 191, 171), perDay: 260, robots: 0.01, notFound: 0.1 });
    crawl({ ua: 'Mozilla/5.0 (compatible; MJ12bot/v1.4.8; http://mj12bot.com/)', ip: () => `${int(80, 95)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`, perDay: 110, notFound: 0.2, search: true });

    // Link previews
    crawl({ ua: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', ip: v4(69, 171, 249), perDay: 18, thumbs: 0.5 });
    crawl({ ua: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', ip: v4(35, 227, 62), perDay: 14, thumbs: 0.5 });

    // Monitors and feed readers
    for (let d = 0; d < DAYS; d++) for (let m = 0; m < 1440; m += 10) push(START + d * DAY + m * 60000 + 7000, '192.0.2.200', 'Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)', 'HEAD', '/', 200, 0);
    for (let d = 0; d < DAYS; d++) for (let h = 0; h < 24; h += 2) push(START + d * DAY + h * 3600000 + 1200000, '192.0.2.201', 'Feedly/1.0 (+http://www.feedly.com/fetcher.html; 37 subscribers)', 'GET', '/feed.xml', 200, 91544);

    // Scripts: a one-off bulk downloader, a feed poller, vulnerability probes and a headless browser
    {
      let t = START + 2 * DAY + 13 * 3600000;
      const order = models.slice().sort(() => rnd() - 0.5);
      for (let pass = 0; pass < 2; pass++) for (const m of order) { push(t, '192.0.2.10', 'python-requests/2.32.3', 'GET', `/download/${m.slug}.zip`, 200, m.size); t += int(2500, 9000); }
    }
    crawl({ ua: 'curl/8.5.0', ip: '192.0.2.44', perDay: 10, robots: 0 });
    const PROBES = ['/wp-login.php', '/.env', '/xmlrpc.php', '/wp-admin/setup-config.php', '/.git/config', '/phpmyadmin/', '/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php', '/config.json'];
    for (let d = 0; d < DAYS; d++) for (let i = int(30, 60); i > 0; i--) push(tUniform(d), `198.51.100.${int(100, 140)}`, '-', 'GET', pickOne(PROBES), 404, 612);
    for (let d = 11; d <= 12; d++) {
      let t = START + d * DAY + 2 * 3600000;
      for (let i = 0; i < 160; i++) { const m = pickOne(models); push(t, '192.0.2.77', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/129.0.0.0 Safari/537.36', 'GET', `/models/${m.slug}`, 200, m.page); push(t + 300, '192.0.2.77', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/129.0.0.0 Safari/537.36', 'GET', `/thumbs/${m.slug}.webp`, 200, m.thumb); t += int(4000, 20000); }
    }

    // The headline case: an undeclared scraper with a normal Chrome user agent mirroring every model
    {
      const ua = BROWSERS[0];
      const FORMATS = ['zip', 'zip?format=glb', 'zip?format=fbx', 'zip?format=obj'];
      for (let d = 8; d <= 10; d++) {
        let t = START + d * DAY + int(0, 2) * 3600000;
        const end = t + int(8, 10) * 3600000;
        while (t < end) {
          for (const m of models) {
            if (t >= end) break;
            const ip = `203.0.113.${int(14, 17)}`;
            push(t, ip, ua, 'GET', `/models/${m.slug}`, 200, m.page);
            const fmt = pickOne(FORMATS);
            push(t + int(200, 900), ip, ua, 'GET', `/download/${m.slug}.${fmt}`, 200, m.size);
            t += int(1500, 4000);
          }
          t += int(60, 120) * 60000; // pause between passes
        }
      }
    }

    // Format as nginx/Apache combined log lines, in time order
    events.sort((a, b) => a[0] - b[0]);
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const p2 = n => (n < 10 ? '0' : '') + n;
    const out = new Array(events.length);
    for (let i = 0; i < events.length; i++) {
      const [t, ip, ua, method, path, status, bytes, ref] = events[i];
      const d = new Date(t);
      const ts = `${p2(d.getUTCDate())}/${MON[d.getUTCMonth()]}/${d.getUTCFullYear()}:${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`;
      out[i] = `${ip} - - [${ts}] "${method} ${path} HTTP/1.1" ${status} ${bytes} "${ref}" "${ua}"`;
    }
    return out.join('\n');
  }

  const api = { generate, SAMPLE_ROBOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CrawlLedgerSample = api;
})(typeof window !== 'undefined' ? window : globalThis);
