/* Crawl Ledger — log parsing, bot classification, aggregation and rule generation.
   Pure functions, no DOM. Runs in the browser (window.CrawlLedger) and in node (module.exports). */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Categories (stack order = palette order; color follows the category, never rank)
  // ---------------------------------------------------------------------------
  const CATEGORIES = [
    { id: 'human', label: 'Human visitors', color: 'var(--cat-human)' },
    { id: 'search', label: 'Search engines', color: 'var(--series-1)' },
    { id: 'ai-training', label: 'AI training crawlers', color: 'var(--series-2)' },
    { id: 'ai-assistant', label: 'AI assistants & AI search', color: 'var(--series-3)' },
    { id: 'seo', label: 'SEO & marketing tools', color: 'var(--series-4)' },
    { id: 'social', label: 'Link previews', color: 'var(--series-5)' },
    { id: 'scripts', label: 'Scripts & HTTP libraries', color: 'var(--series-6)' },
    { id: 'other', label: 'Other declared bots', color: 'var(--series-7)' },
    { id: 'suspicious', label: 'Suspicious / unverified', color: 'var(--series-8)' },
  ];
  const CAT_BY_ID = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

  // ---------------------------------------------------------------------------
  // Known user agents. `token` is matched case-insensitively against the UA and is
  // also what the generated server rules match on. `robots` is the robots.txt product token.
  // `verify` holds published IP ranges (snapshot) for crawlers that are commonly spoofed.
  // ---------------------------------------------------------------------------
  const SIGNATURES = [
    // AI training / dataset crawlers
    { token: 'GPTBot', name: 'GPTBot', op: 'OpenAI', cat: 'ai-training', verify: ['20.171.206.0/24', '20.171.207.0/24', '52.230.152.0/24'] },
    { token: 'ClaudeBot', name: 'ClaudeBot', op: 'Anthropic', cat: 'ai-training' },
    { token: 'anthropic-ai', name: 'anthropic-ai', op: 'Anthropic', cat: 'ai-training' },
    { token: 'CCBot', name: 'CCBot', op: 'Common Crawl', cat: 'ai-training' },
    { token: 'Bytespider', name: 'Bytespider', op: 'ByteDance', cat: 'ai-training' },
    { token: 'meta-externalagent', name: 'meta-externalagent', op: 'Meta', cat: 'ai-training' },
    { token: 'FacebookBot', name: 'FacebookBot', op: 'Meta', cat: 'ai-training' },
    { token: 'Amazonbot', name: 'Amazonbot', op: 'Amazon', cat: 'ai-training' },
    { token: 'Applebot-Extended', name: 'Applebot-Extended', op: 'Apple', cat: 'ai-training' },
    { token: 'cohere-training-data-crawler', name: 'cohere-training-data-crawler', op: 'Cohere', cat: 'ai-training' },
    { token: 'Diffbot', name: 'Diffbot', op: 'Diffbot', cat: 'ai-training' },
    { token: 'ImagesiftBot', name: 'ImagesiftBot', op: 'Hive', cat: 'ai-training' },
    { token: 'Timpibot', name: 'Timpibot', op: 'Timpi', cat: 'ai-training' },
    { token: 'omgili', name: 'omgili', op: 'Webz.io', cat: 'ai-training' },
    { token: 'AI2Bot', name: 'AI2Bot', op: 'Allen Institute', cat: 'ai-training' },
    { token: 'PanguBot', name: 'PanguBot', op: 'Huawei', cat: 'ai-training' },
    // AI assistants and AI search (mostly user-triggered fetches)
    { token: 'ChatGPT-User', name: 'ChatGPT-User', op: 'OpenAI', cat: 'ai-assistant' },
    { token: 'OAI-SearchBot', name: 'OAI-SearchBot', op: 'OpenAI', cat: 'ai-assistant' },
    { token: 'Claude-User', name: 'Claude-User', op: 'Anthropic', cat: 'ai-assistant' },
    { token: 'Claude-SearchBot', name: 'Claude-SearchBot', op: 'Anthropic', cat: 'ai-assistant' },
    { token: 'PerplexityBot', name: 'PerplexityBot', op: 'Perplexity', cat: 'ai-assistant' },
    { token: 'Perplexity-User', name: 'Perplexity-User', op: 'Perplexity', cat: 'ai-assistant' },
    { token: 'meta-externalfetcher', name: 'meta-externalfetcher', op: 'Meta', cat: 'ai-assistant' },
    { token: 'DuckAssistBot', name: 'DuckAssistBot', op: 'DuckDuckGo', cat: 'ai-assistant' },
    { token: 'MistralAI-User', name: 'MistralAI-User', op: 'Mistral', cat: 'ai-assistant' },
    { token: 'YouBot', name: 'YouBot', op: 'You.com', cat: 'ai-assistant' },
    // Search engines
    { token: 'Googlebot', name: 'Googlebot', op: 'Google', cat: 'search', verify: ['66.249.64.0/19'] },
    { token: 'Google-InspectionTool', name: 'Google-InspectionTool', op: 'Google', cat: 'search', robots: 'Googlebot', verify: ['66.249.64.0/19'] },
    { token: 'bingbot', name: 'bingbot', op: 'Microsoft', cat: 'search', verify: ['157.55.39.0/24', '207.46.13.0/24', '40.77.167.0/24', '13.66.139.0/24', '52.167.144.0/24'] },
    { token: 'DuckDuckBot', name: 'DuckDuckBot', op: 'DuckDuckGo', cat: 'search' },
    { token: 'YandexBot', name: 'YandexBot', op: 'Yandex', cat: 'search' },
    { token: 'Baiduspider', name: 'Baiduspider', op: 'Baidu', cat: 'search' },
    { token: 'Applebot', name: 'Applebot', op: 'Apple', cat: 'search' },
    { token: 'PetalBot', name: 'PetalBot', op: 'Huawei', cat: 'search' },
    { token: 'Qwantbot', name: 'Qwantbot', op: 'Qwant', cat: 'search' },
    { token: 'SeznamBot', name: 'SeznamBot', op: 'Seznam', cat: 'search' },
    // SEO and marketing
    { token: 'AhrefsBot', name: 'AhrefsBot', op: 'Ahrefs', cat: 'seo' },
    { token: 'SemrushBot', name: 'SemrushBot', op: 'Semrush', cat: 'seo' },
    { token: 'MJ12bot', name: 'MJ12bot', op: 'Majestic', cat: 'seo' },
    { token: 'DotBot', name: 'DotBot', op: 'Moz', cat: 'seo' },
    { token: 'rogerbot', name: 'rogerbot', op: 'Moz', cat: 'seo' },
    { token: 'DataForSeoBot', name: 'DataForSeoBot', op: 'DataForSEO', cat: 'seo' },
    { token: 'BLEXBot', name: 'BLEXBot', op: 'WebMeUp', cat: 'seo' },
    { token: 'serpstatbot', name: 'serpstatbot', op: 'Serpstat', cat: 'seo' },
    { token: 'Barkrowler', name: 'Barkrowler', op: 'Babbar', cat: 'seo' },
    // Link previews
    { token: 'facebookexternalhit', name: 'facebookexternalhit', op: 'Meta', cat: 'social' },
    { token: 'Twitterbot', name: 'Twitterbot', op: 'X', cat: 'social' },
    { token: 'Slackbot', name: 'Slackbot', op: 'Slack', cat: 'social' },
    { token: 'Discordbot', name: 'Discordbot', op: 'Discord', cat: 'social' },
    { token: 'LinkedInBot', name: 'LinkedInBot', op: 'LinkedIn', cat: 'social' },
    { token: 'TelegramBot', name: 'TelegramBot', op: 'Telegram', cat: 'social' },
    { token: 'WhatsApp', name: 'WhatsApp', op: 'Meta', cat: 'social' },
    { token: 'redditbot', name: 'redditbot', op: 'Reddit', cat: 'social' },
    { token: 'Pinterestbot', name: 'Pinterestbot', op: 'Pinterest', cat: 'social' },
    // Scripts and HTTP libraries
    { token: 'HeadlessChrome', name: 'HeadlessChrome', op: 'Automated browser', cat: 'scripts' },
    { token: 'PhantomJS', name: 'PhantomJS', op: 'Automated browser', cat: 'scripts' },
    { token: 'python-requests', name: 'python-requests', op: 'Python script', cat: 'scripts' },
    { token: 'python-urllib', name: 'Python-urllib', op: 'Python script', cat: 'scripts' },
    { token: 'aiohttp', name: 'aiohttp', op: 'Python script', cat: 'scripts' },
    { token: 'httpx', name: 'python-httpx', op: 'Python script', cat: 'scripts' },
    { token: 'Scrapy', name: 'Scrapy', op: 'Scraping framework', cat: 'scripts' },
    { token: 'curl/', name: 'curl', op: 'Command line', cat: 'scripts' },
    { token: 'Wget', name: 'Wget', op: 'Command line', cat: 'scripts' },
    { token: 'Go-http-client', name: 'Go-http-client', op: 'Go program', cat: 'scripts' },
    { token: 'node-fetch', name: 'node-fetch', op: 'Node.js script', cat: 'scripts' },
    { token: 'axios', name: 'axios', op: 'Node.js script', cat: 'scripts' },
    { token: 'undici', name: 'undici', op: 'Node.js script', cat: 'scripts' },
    { token: 'okhttp', name: 'okhttp', op: 'Java/Android', cat: 'scripts' },
    { token: 'Java/', name: 'Java', op: 'Java program', cat: 'scripts' },
    { token: 'libwww-perl', name: 'libwww-perl', op: 'Perl script', cat: 'scripts' },
    // Other well-known, usually harmless
    { token: 'UptimeRobot', name: 'UptimeRobot', op: 'Uptime monitor', cat: 'other' },
    { token: 'Feedly', name: 'Feedly', op: 'Feed reader', cat: 'other' },
    { token: 'Feedbin', name: 'Feedbin', op: 'Feed reader', cat: 'other' },
    { token: 'NewsBlur', name: 'NewsBlur', op: 'Feed reader', cat: 'other' },
    { token: 'archive.org_bot', name: 'archive.org_bot', op: 'Internet Archive', cat: 'other' },
  ].map(s => Object.assign({ lc: s.token.toLowerCase(), robots: s.token }, s));

  // Robots-only opt-out tokens that never appear in logs but matter when blocking AI training.
  const AI_OPT_OUT_TOKENS = ['Google-Extended', 'Applebot-Extended'];

  const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  const LARGE_RESPONSE = 1e6; // a "large file" response, in bytes

  // ---------------------------------------------------------------------------
  // Parsing
  // ---------------------------------------------------------------------------
  // Apache/nginx combined (and common) log format.
  const CLF = /^(\S+) \S+ \S+ \[(\d{1,2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?: ([+-]\d{4}))?\] "([^"]*)" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function parseClf(line) {
    const m = CLF.exec(line);
    if (!m) return null;
    const req = m[9].split(' ');
    const method = req.length >= 2 ? req[0] : '-';
    const path = req.length >= 2 ? req[1] : (m[9] || '-');
    const mon = MONTHS[m[3]];
    if (mon === undefined) return null;
    const day = `${m[4]}-${pad(mon + 1)}-${pad(+m[2])}`;
    return {
      ip: m[1], day, minute: `${day}T${m[5]}:${m[6]}`,
      method, path, status: +m[10], bytes: m[11] === '-' ? 0 : +m[11],
      ua: m[13] === undefined ? '' : m[13],
    };
  }

  function pick(o, keys) {
    for (const k of keys) {
      let v = o;
      for (const part of k.split('.')) { v = v == null ? undefined : v[part]; }
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }

  // JSON lines: Caddy access logs, nginx/Traefik json, or a generic {ip, time, path, status, bytes, ua} shape.
  function parseJson(line) {
    let o;
    try { o = JSON.parse(line); } catch (e) { return null; }
    if (!o || typeof o !== 'object') return null;
    const ip = pick(o, ['request.remote_ip', 'request.client_ip', 'remote_ip', 'client_ip', 'ip', 'remote_addr', 'ClientHost', 'ClientIP', 'clientIP']);
    let path = pick(o, ['request.uri', 'uri', 'path', 'url', 'request_uri', 'RequestPath', 'ClientRequestURI']);
    const status = +pick(o, ['status', 'response.status', 'DownstreamStatus', 'EdgeResponseStatus', 'status_code']);
    const bytes = +(pick(o, ['size', 'bytes', 'body_bytes_sent', 'bytes_sent', 'response.size', 'DownstreamContentSize', 'EdgeResponseBytes']) || 0);
    let ua = pick(o, ['request.headers.User-Agent', 'user_agent', 'ua', 'http_user_agent', 'userAgent', 'request_User-Agent', 'ClientRequestUserAgent']);
    if (Array.isArray(ua)) ua = ua[0];
    const method = pick(o, ['request.method', 'method', 'request_method', 'RequestMethod', 'ClientRequestMethod']) || 'GET';
    const t = pick(o, ['ts', 'time', 'timestamp', '@timestamp', 'time_local', 'StartUTC', 'EdgeStartTimestamp']);
    if (!ip || !path || !status || t === undefined) return null;
    let d;
    if (typeof t === 'number') d = new Date(t > 1e14 ? t / 1e6 : t > 1e11 ? t : t * 1000);
    else d = new Date(t);
    if (isNaN(d)) return null;
    const iso = d.toISOString();
    if (/^https?:\/\//.test(path)) { try { const u = new URL(path); path = u.pathname + u.search; } catch (e) { /* keep */ } }
    return { ip: String(ip), day: iso.slice(0, 10), minute: iso.slice(0, 16), method: String(method), path: String(path), status, bytes: isFinite(bytes) ? bytes : 0, ua: ua ? String(ua) : '' };
  }

  function parseLine(line) {
    if (!line) return null;
    const c = line.charCodeAt(0);
    if (c === 123 /* { */) return parseJson(line);
    return parseClf(line);
  }

  // ---------------------------------------------------------------------------
  // IP helpers
  // ---------------------------------------------------------------------------
  function ipv4ToInt(ip) {
    const p = ip.split('.');
    if (p.length !== 4) return null;
    let n = 0;
    for (const x of p) { const v = +x; if (!(v >= 0 && v <= 255) || x === '') return null; n = n * 256 + v; }
    return n;
  }
  function inCidr(ip, cidr) {
    const [base, bitsStr] = cidr.split('/');
    const a = ipv4ToInt(ip), b = ipv4ToInt(base);
    if (a === null || b === null) return false;
    const bits = +bitsStr;
    const size = Math.pow(2, 32 - bits);
    return Math.floor(a / size) === Math.floor(b / size);
  }
  // Network prefix used to group clients: IPv4 /24, IPv6 /48.
  function prefixOf(ip) {
    if (ip.indexOf(':') >= 0) {
      const groups = expandV6(ip);
      return groups ? groups.slice(0, 3).join(':') + '::/48' : ip;
    }
    const p = ip.split('.');
    return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.0/24` : ip;
  }
  function expandV6(ip) {
    const parts = ip.split('::');
    if (parts.length > 2) return null;
    const head = parts[0] ? parts[0].split(':') : [];
    const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
    const fill = parts.length === 2 ? 8 - head.length - tail.length : 0;
    const all = head.concat(Array(Math.max(0, fill)).fill('0'), tail);
    return all.length === 8 ? all.map(g => (parseInt(g, 16) || 0).toString(16)) : null;
  }

  // ---------------------------------------------------------------------------
  // Classification
  // ---------------------------------------------------------------------------
  const GENERIC_BOT = /([a-z0-9][a-z0-9._-]*(?:bot|crawler|spider|crawl|fetcher|scraper|slurp))\b/i;
  const BROWSER = /^Mozilla\/5\.0 \(.+(?:Chrome|Safari|Firefox|Edg|OPR)\/\d/;

  // Tokens from unknown user agents end up in generated server configs: keep them to inert characters.
  function safeToken(t) { return t.replace(/\/.*$/, '').replace(/[^A-Za-z0-9._-]/g, ''); }

  function classify(ua, ip) {
    const lc = ua.toLowerCase();
    if (!ua || ua === '-') return { key: 'no-ua', name: 'No user agent', cat: 'scripts', op: 'Unidentified', token: null, noUa: true };
    for (const s of SIGNATURES) {
      if (lc.indexOf(s.lc) >= 0) {
        if (s.verify) {
          const ok = s.verify.some(c => inCidr(ip, c));
          if (!ok) return { key: s.token + ':unverified', name: `${s.name} (unverified IP)`, cat: 'suspicious', op: `Claims ${s.op}`, token: s.token, sig: s, verified: 'failed', ipRule: true };
          return { key: s.token, name: s.name, cat: s.cat, op: s.op, token: s.token, robots: s.robots, sig: s, verified: 'verified' };
        }
        return { key: s.token, name: s.name, cat: s.cat, op: s.op, token: s.token, robots: s.robots, sig: s, verified: 'unchecked' };
      }
    }
    const g = GENERIC_BOT.exec(ua);
    if (g) return { key: 'bot:' + g[1].toLowerCase(), name: g[1], cat: 'other', op: 'Self-declared bot', token: safeToken(g[1]), robots: safeToken(g[1]), verified: 'unchecked' };
    if (BROWSER.test(ua)) return { key: 'h:' + prefixOf(ip), name: 'Human visitors', cat: 'human', op: 'Browsers', token: null, human: true };
    const first = ua.split(/[\s(;]/)[0].slice(0, 40) || 'unknown';
    const safe = safeToken(first);
    return { key: 'ua:' + first.toLowerCase(), name: first, cat: 'other', op: 'Unrecognised client', token: safe.length >= 3 ? safe : null, verified: 'unchecked' };
  }

  // ---------------------------------------------------------------------------
  // robots.txt (RFC 9309: longest match wins, allow wins ties, * and $ supported)
  // ---------------------------------------------------------------------------
  function parseRobots(txt) {
    const groups = [];
    let cur = null, lastWasAgent = false;
    for (let raw of String(txt || '').split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, '').trim();
      const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
      if (!m) continue;
      const field = m[1].toLowerCase(), value = m[2].trim();
      if (field === 'user-agent') {
        if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
        cur.agents.push(value.toLowerCase());
        lastWasAgent = true;
      } else if (field === 'allow' || field === 'disallow') {
        lastWasAgent = false;
        if (!cur) continue;
        if (value === '' && field === 'disallow') continue;
        cur.rules.push({ allow: field === 'allow', path: value, re: robotsPattern(value), len: value.length });
      } else {
        lastWasAgent = false;
      }
    }
    return groups;
  }
  function robotsPattern(p) {
    const anchored = p.endsWith('$');
    const body = (anchored ? p.slice(0, -1) : p).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp('^' + body + (anchored ? '$' : ''));
  }
  function rulesFor(groups, token) {
    const t = (token || '').toLowerCase();
    let matched = t ? groups.filter(g => g.agents.some(a => a !== '*' && t.indexOf(a) === 0)) : [];
    if (!matched.length) matched = groups.filter(g => g.agents.indexOf('*') >= 0);
    return matched.reduce((acc, g) => acc.concat(g.rules), []);
  }
  function isAllowed(rules, path) {
    if (path === '/robots.txt') return true;
    let best = null;
    for (const r of rules) {
      if (r.re.test(path) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
    }
    return !best || best.allow;
  }

  // ---------------------------------------------------------------------------
  // Aggregation
  // ---------------------------------------------------------------------------
  function newAgg(c) {
    return {
      key: c.key, name: c.name, cat: c.cat, op: c.op, token: c.token, robots: c.robots || null,
      verified: c.verified || null, noUa: !!c.noUa, ipRule: !!c.ipRule, human: !!c.human,
      requests: 0, bytes: 0, largeReq: 0, largeBytes: 0, assetReq: 0, htmlReq: 0, robotsFetches: 0,
      status: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
      ips: new Map(), paths: new Map(), days: new Map(), minutes: new Map(), uas: new Set(),
      first: null, last: null,
    };
  }
  function bump(map, k, bytes) {
    let v = map.get(k);
    if (!v) { v = { n: 0, b: 0 }; map.set(k, v); }
    v.n++; v.b += bytes;
  }
  function mergeMap(into, from) {
    for (const [k, v] of from) {
      const t = into.get(k);
      if (t) { t.n += v.n; t.b += v.b; } else into.set(k, { n: v.n, b: v.b });
    }
  }
  const ASSET = /\.(?:css|js|mjs|woff2?|ttf|ico|svg|png|jpe?g|gif|webp|avif)(?:\?|$)/i;
  const HTMLISH = /^\/[^.?]*(?:\?.*)?$|\.html?(?:\?|$)/i;

  function createAnalyzer() {
    const aggs = new Map();
    const uaCache = new Map();
    const st = { lines: 0, parsed: 0, skipped: 0, formats: { clf: 0, json: 0 }, skippedSamples: [] };

    function addLine(line) {
      if (!line || !line.trim()) return;
      st.lines++;
      const r = parseLine(line.trim());
      if (!r) { st.skipped++; if (st.skippedSamples.length < 3) st.skippedSamples.push(line.slice(0, 160)); return; }
      st.parsed++;
      st.formats[line.trim()[0] === '{' ? 'json' : 'clf']++;
      // Classification depends on the IP only for browsers (grouped by network) and spoofable crawlers.
      let c = uaCache.get(r.ua);
      if (c === undefined) {
        c = classify(r.ua, '0.0.0.0');
        if (uaCache.size < 50000) uaCache.set(r.ua, c);
      }
      if (c.human) c = { key: 'h:' + prefixOf(r.ip), name: c.name, cat: c.cat, op: c.op, token: null, human: true };
      else if (c.sig && c.sig.verify) c = classify(r.ua, r.ip);
      let a = aggs.get(c.key);
      if (!a) { a = newAgg(c); aggs.set(c.key, a); }
      a.requests++; a.bytes += r.bytes;
      if (r.bytes >= LARGE_RESPONSE) { a.largeReq++; a.largeBytes += r.bytes; }
      const pathOnly = r.path.length > 300 ? r.path.slice(0, 300) : r.path;
      if (pathOnly === '/robots.txt') a.robotsFetches++;
      else if (ASSET.test(pathOnly)) a.assetReq++;
      else if (HTMLISH.test(pathOnly)) a.htmlReq++;
      const s = r.status;
      a.status[s < 300 ? '2xx' : s < 400 ? '3xx' : s < 500 ? '4xx' : '5xx']++;
      bump(a.ips, r.ip, r.bytes);
      bump(a.paths, pathOnly, r.bytes);
      bump(a.days, r.day, r.bytes);
      bump(a.minutes, r.minute, r.bytes);
      if (a.uas.size < 4 && r.ua) a.uas.add(r.ua.slice(0, 300));
      if (!a.first || r.minute < a.first) a.first = r.minute;
      if (!a.last || r.minute > a.last) a.last = r.minute;
    }

    function finish(opts) {
      return finalize(aggs, st, opts || {});
    }
    return { addLine, finish, stats: st };
  }

  function peakOf(minutes) {
    let p = 0;
    for (const v of minutes.values()) if (v.n > p) p = v.n;
    return p;
  }
  function percentile(arr, q) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
  }

  function finalize(aggMap, st, opts) {
    const all = Array.from(aggMap.values());
    const totalBytes = all.reduce((s, a) => s + a.bytes, 0);
    const totalReq = all.reduce((s, a) => s + a.requests, 0);

    // Browser-looking traffic is grouped per network prefix; heavy, fast, asset-less prefixes are flagged.
    const humanPrefixes = all.filter(a => a.human);
    for (const a of humanPrefixes) a.peakRpm = peakOf(a.minutes);
    const humanPeaks = humanPrefixes.map(a => a.peakRpm);
    const humanP95 = Math.max(1, percentile(humanPeaks, 0.95));
    const prefixBytes = humanPrefixes.map(a => a.bytes);
    const medianPrefixBytes = percentile(prefixBytes, 0.5);

    const human = newAgg({ key: 'human', name: 'Human visitors', cat: 'human', op: 'Browsers', human: true });
    human.prefixCount = 0;
    const agents = [];
    for (const a of all) {
      if (!a.human) { agents.push(a); continue; }
      const assetShare = a.assetReq / a.requests;
      const largeShare = a.largeReq / a.requests;
      const heavy = a.bytes >= Math.max(1e9, 0.03 * totalBytes, 20 * medianPrefixBytes);
      const fast = a.peakRpm >= Math.max(40, humanP95 * 4);
      const reasons = [];
      if (fast) reasons.push(`peaks at ${a.peakRpm} requests a minute`);
      if (heavy) reasons.push(`pulled ${fmtBytes(a.bytes)}`);
      if (assetShare < 0.1 && a.requests >= 50) reasons.push(`skips page assets (${Math.round(assetShare * 100)}% CSS/JS/images)`);
      if (largeShare >= 0.3) reasons.push(`${Math.round(largeShare * 100)}% of requests are large files`);
      if (a.requests >= 50 && (fast || (heavy && (assetShare < 0.1 || largeShare >= 0.3)))) {
        const prefix = a.key.slice(2);
        a.key = 'net:' + prefix; a.name = `Browser-like client ${prefix}`; a.cat = 'suspicious';
        a.op = 'Browser user agent, bot behaviour'; a.human = false; a.ipRule = true; a.verified = null;
        a.flagReasons = reasons;
        agents.push(a);
        continue;
      }
      human.prefixCount++;
      human.requests += a.requests; human.bytes += a.bytes; human.largeReq += a.largeReq; human.largeBytes += a.largeBytes;
      human.assetReq += a.assetReq; human.htmlReq += a.htmlReq; human.robotsFetches += a.robotsFetches;
      for (const k in a.status) human.status[k] += a.status[k];
      mergeMap(human.ips, a.ips); mergeMap(human.paths, a.paths); mergeMap(human.days, a.days); mergeMap(human.minutes, a.minutes);
      for (const u of a.uas) if (human.uas.size < 4) human.uas.add(u);
      if (!human.first || a.first < human.first) human.first = a.first;
      if (!human.last || a.last > human.last) human.last = a.last;
    }
    if (human.requests) agents.push(human);

    for (const a of agents) {
      if (a.peakRpm === undefined) a.peakRpm = a.human ? humanP95 : peakOf(a.minutes);
      a.share = totalBytes ? a.bytes / totalBytes : 0;
      a.prefixes = Array.from(new Set(Array.from(a.ips.keys()).map(prefixOf)));
    }
    agents.sort((x, y) => y.bytes - x.bytes || y.requests - x.requests);

    const days = Array.from(new Set(agents.flatMap(a => Array.from(a.days.keys())))).sort();
    const result = {
      stats: st, agents, days, totalBytes, totalReq, humanP95,
      firstDay: days[0] || null, lastDay: days[days.length - 1] || null,
    };
    applyRobots(result, opts.robotsTxt || '');
    return result;
  }

  // Recount robots.txt violations; cheap, so it re-runs whenever the robots.txt box changes.
  function applyRobots(result, robotsTxt) {
    const groups = parseRobots(robotsTxt);
    result.robotsGiven = groups.length > 0;
    for (const a of result.agents) {
      a.violations = 0; a.violationBytes = 0;
      if (a.human || !groups.length) continue;
      const rules = rulesFor(groups, a.robots || a.token);
      if (!rules.length) continue;
      for (const [p, v] of a.paths) if (!isAllowed(rules, p)) { a.violations += v.n; a.violationBytes += v.b; }
    }
    return result;
  }

  function dailyByCategory(result, metric) {
    const rows = result.days.map(d => ({ day: d, values: Object.fromEntries(CATEGORIES.map(c => [c.id, 0])) }));
    const idx = new Map(result.days.map((d, i) => [d, i]));
    for (const a of result.agents) {
      for (const [d, v] of a.days) rows[idx.get(d)].values[a.cat] += metric === 'requests' ? v.n : v.b;
    }
    return rows;
  }

  // ---------------------------------------------------------------------------
  // Recommendations
  // ---------------------------------------------------------------------------
  const POLICIES = {
    balanced: { label: 'Balanced', hint: 'Keep search and user-triggered AI fetches, stop training crawlers and heavy scrapers, slow down SEO tools.' },
    'no-ai': { label: 'No AI', hint: 'Block every AI crawler and assistant, slow down SEO tools, keep search.' },
    bandwidth: { label: 'Bandwidth only', hint: 'Ignore who it is; act only on clients that cost real bandwidth.' },
  };

  function recommend(a, policy, ctx) {
    const why = [];
    if (a.human) return { action: 'allow', why: ['Real visitors. Never blocked.'] };
    const big = a.share >= 0.05 || a.bytes >= 5e9;
    const notable = a.share >= 0.01 || a.bytes >= 1e9;
    if (a.violations > 0) why.push(`${fmtInt(a.violations)} requests to paths your robots.txt disallows`);
    if (a.verified === 'failed') why.push('claims to be a search crawler but its IPs are outside the published ranges');
    if (big) why.push(`${fmtBytes(a.bytes)} served (${pct(a.share)} of all bandwidth)`);
    if (a.flagReasons) why.push(...a.flagReasons.filter(r => !(big && r.startsWith('pulled'))));
    if (a.peakRpm >= ctx.rateLimit * 2) why.push(`peaks at ${a.peakRpm} requests a minute`);
    let action;
    if (policy === 'bandwidth') {
      action = big ? 'block' : notable || a.peakRpm > ctx.rateLimit ? 'ratelimit' : 'allow';
      if (a.verified === 'failed' && notable) action = 'block';
    } else {
      switch (a.cat) {
        case 'search': action = a.peakRpm > ctx.rateLimit * 3 ? 'ratelimit' : 'allow'; if (action === 'allow') why.push('sends you visitors'); break;
        case 'ai-training': action = 'block'; why.push('collects pages for model training; no visitors in return'); break;
        case 'ai-assistant': action = policy === 'no-ai' ? 'block' : big ? 'ratelimit' : 'allow'; if (action === 'allow') why.push('fetches pages when a person asks about them; can send referrals'); break;
        case 'seo': action = big ? 'block' : 'ratelimit'; if (action === 'ratelimit') why.push('third-party SEO index; little value to a small site'); break;
        case 'social': action = big ? 'ratelimit' : 'allow'; if (action === 'allow') why.push('builds link previews when your pages are shared'); break;
        case 'scripts': action = notable || a.violations > 0 ? 'block' : 'ratelimit'; if (action === 'ratelimit') why.push('generic HTTP client; slow it down rather than break legitimate tools'); break;
        case 'suspicious': action = notable || a.verified === 'failed' ? 'block' : 'ratelimit'; break;
        default: action = big ? 'block' : notable || a.violations > 0 ? 'ratelimit' : 'allow'; if (action === 'allow') why.push('small footprint'); break;
      }
    }
    if (!why.length) why.push(action === 'allow' ? 'small footprint' : 'matches the selected policy');
    return { action, why };
  }

  // ---------------------------------------------------------------------------
  // Rule generation
  // ---------------------------------------------------------------------------
  function rateLimitSavings(a, limit) {
    let saved = 0;
    for (const v of a.minutes.values()) if (v.n > limit) saved += v.b * (v.n - limit) / v.n;
    return saved;
  }
  function robotsBytes(a) { const v = a.paths.get('/robots.txt'); return v ? v.b : 0; }

  function estimateSavings(result, decisions, limit) {
    let blocked = 0, limited = 0;
    for (const a of result.agents) {
      const d = decisions.get(a.key);
      if (d === 'block') blocked += a.bytes - robotsBytes(a);
      else if (d === 'ratelimit') limited += rateLimitSavings(a, limit);
    }
    return { blocked, limited, total: blocked + limited, share: result.totalBytes ? (blocked + limited) / result.totalBytes : 0 };
  }

  function uaRegexToken(t) { return t.replace(/[.*+?^${}()|[\]\\/]/g, m => m === '/' ? '/' : '\\' + m); }
  function cfString(s) { return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }

  function buildRules(result, decisions, opts) {
    const limit = opts.rateLimit;
    const pick = act => result.agents.filter(a => decisions.get(a.key) === act && !a.human);
    const blocked = pick('block'), limited = pick('ratelimit');
    const uaOf = list => list.filter(a => a.token && !a.ipRule && !a.noUa);
    const netsOf = list => Array.from(new Set(list.filter(a => a.ipRule).flatMap(a => a.prefixes))).sort();
    const blockUa = uaOf(blocked), limitUa = uaOf(limited);
    const blockNets = netsOf(blocked), limitNets = netsOf(limited);
    const blockNoUa = blocked.some(a => a.noUa), limitNoUa = limited.some(a => a.noUa);
    const blocksAiTraining = blocked.some(a => a.cat === 'ai-training');
    const stamp = `# Generated by Crawl Ledger from ${result.firstDay} to ${result.lastDay} logs`;
    const label = a => `${a.name} (${fmtBytes(a.bytes)})`;

    // robots.txt — only polite crawlers obey it, so it is the first layer, not the only one.
    const r = [stamp, '# robots.txt is a request, not enforcement. Pair it with a server rule.', ''];
    const robotsBlocked = Array.from(new Set(blockUa.filter(a => a.cat !== 'scripts' && a.robots).map(a => a.robots)));
    if (blocksAiTraining) for (const t of AI_OPT_OUT_TOKENS) if (robotsBlocked.indexOf(t) < 0) robotsBlocked.push(t);
    for (const t of robotsBlocked) r.push(`User-agent: ${t}`, 'Disallow: /', '');
    const delayed = Array.from(new Set(limitUa.filter(a => a.cat !== 'scripts' && a.robots).map(a => a.robots)));
    if (delayed.length) {
      r.push('# Crawl-delay is honoured by some crawlers (e.g. bingbot, YandexBot, AhrefsBot, SemrushBot) and ignored by others.');
      for (const t of delayed) r.push(`User-agent: ${t}`, `Crawl-delay: ${Math.max(1, Math.round(60 / limit))}`, '');
    }
    if (opts.robotsTxt && opts.robotsTxt.trim()) r.push('# --- your existing rules ---', opts.robotsTxt.trim());
    else r.push('User-agent: *', 'Allow: /');
    const robots = r.join('\n') + '\n';

    // nginx
    const n = [stamp, '# Put the map/geo/zone blocks in the http {} context and the if/limit_req lines in your server {} block.', ''];
    n.push('map $http_user_agent $crawl_block {', '    default 0;');
    if (blockNoUa) n.push('    ""      1;   # empty user agent', '    "-"     1;');
    for (const a of blockUa) n.push(`    ~*${uaRegexToken(a.token)}  1;   # ${label(a)}`);
    n.push('}', '');
    if (blockNets.length) {
      n.push('geo $crawl_block_net {', '    default 0;');
      for (const p of blockNets) n.push(`    ${p}  1;`);
      n.push('}', '');
    }
    if (limitUa.length || limitNoUa) {
      n.push('map $http_user_agent $crawl_rl_agent {', '    default "";');
      if (limitNoUa) n.push('    ""      noua;', '    "-"     noua;');
      for (const a of limitUa) n.push(`    ~*${uaRegexToken(a.token)}  ${a.token.toLowerCase().replace(/[^a-z0-9]/g, '')};`);
      n.push('}', `limit_req_zone $crawl_rl_agent zone=crawl_agents:10m rate=${limit}r/m;`, '');
    }
    if (limitNets.length) {
      n.push('geo $crawl_rl_net {', '    default 0;');
      for (const p of limitNets) n.push(`    ${p}  1;`);
      n.push('}', 'map $crawl_rl_net $crawl_rl_ip {', '    0 "";', '    1 $binary_remote_addr;', '}',
        `limit_req_zone $crawl_rl_ip zone=crawl_nets:10m rate=${limit}r/m;`, '');
    }
    n.push('server {', '    # ...your existing config...');
    n.push('    if ($crawl_block) { return 403; }');
    if (blockNets.length) n.push('    if ($crawl_block_net) { return 403; }');
    if (limitUa.length || limitNoUa) n.push('    limit_req zone=crawl_agents burst=10 nodelay;');
    if (limitNets.length) n.push('    limit_req zone=crawl_nets burst=10 nodelay;');
    if (limitUa.length || limitNoUa || limitNets.length) n.push('    limit_req_status 429;');
    n.push('}');
    const nginx = n.join('\n') + '\n';

    // Apache (.htaccess)
    const ap = [stamp, '# .htaccess (needs mod_rewrite). Apache has no built-in request-rate limiter;', '# for rate limits use mod_qos / mod_evasive or the Cloudflare rules.', '', 'RewriteEngine On'];
    const allUaBlock = blockUa.map(a => uaRegexToken(a.token));
    if (allUaBlock.length) {
      ap.push(`RewriteCond %{HTTP_USER_AGENT} (${allUaBlock.join('|')}) [NC${blockNoUa ? ',OR' : ''}]`);
      if (blockNoUa) ap.push('RewriteCond %{HTTP_USER_AGENT} ^-?$');
      ap.push('RewriteRule .* - [F,L]');
    } else if (blockNoUa) ap.push('RewriteCond %{HTTP_USER_AGENT} ^-?$', 'RewriteRule .* - [F,L]');
    if (blockNets.length) {
      ap.push('', '<RequireAll>', '    Require all granted');
      for (const p of blockNets) ap.push(`    Require not ip ${p}`);
      ap.push('</RequireAll>');
    }
    if (limitUa.length || limitNets.length || limitNoUa) {
      ap.push('', '# Rate-limit candidates (configure in mod_qos or at your CDN):');
      for (const a of limited) ap.push(`#   ${a.ipRule ? a.prefixes.join(', ') : a.token || a.name} -> ${limit} requests/minute`);
    }
    const apache = ap.join('\n') + '\n';

    // Caddy
    const cd = [stamp, '# Inside your site block. Rate limiting needs the caddy-ratelimit plugin (github.com/mholt/caddy-ratelimit).', ''];
    if (allUaBlock.length) cd.push('@crawl_block header_regexp User-Agent (?i)(' + allUaBlock.join('|') + ')', 'respond @crawl_block 403', '');
    if (blockNoUa) cd.push('@crawl_no_ua header User-Agent ""', 'respond @crawl_no_ua 403', '@crawl_missing_ua not header User-Agent *', 'respond @crawl_missing_ua 403', '');
    if (blockNets.length) cd.push('@crawl_block_net remote_ip ' + blockNets.join(' '), 'respond @crawl_block_net 403', '');
    if (limitUa.length || limitNets.length) {
      cd.push('rate_limit {');
      if (limitUa.length) cd.push('    zone crawl_agents {', '        match {', '            header_regexp User-Agent (?i)(' + limitUa.map(a => uaRegexToken(a.token)).join('|') + ')', '        }', '        key {http.request.header.User-Agent}', `        events ${limit}`, '        window 1m', '    }');
      if (limitNets.length) cd.push('    zone crawl_nets {', '        match {', '            remote_ip ' + limitNets.join(' '), '        }', '        key {remote_host}', `        events ${limit}`, '        window 1m', '    }');
      cd.push('}');
    }
    const caddy = cd.join('\n') + '\n';

    // Cloudflare WAF expressions
    const cfParts = blockUa.map(a => `(lower(http.user_agent) contains ${cfString(a.token.toLowerCase())})`);
    if (blockNoUa) cfParts.push('(http.user_agent eq "")');
    if (blockNets.length) cfParts.push(`(ip.src in {${blockNets.join(' ')}})`);
    const cfl = [];
    if (limitUa.length) cfl.push(...limitUa.map(a => `(lower(http.user_agent) contains ${cfString(a.token.toLowerCase())})`));
    if (limitNoUa) cfl.push('(http.user_agent eq "")');
    if (limitNets.length) cfl.push(`(ip.src in {${limitNets.join(' ')}})`);
    const cf = [stamp.replace('# ', '// '), '// Security > WAF > Custom rules > Create rule > Edit expression', '// Action: Block', '', cfParts.length ? cfParts.join('\nor ') : '// nothing to block under the current choices', ''];
    if (cfl.length) cf.push('// Security > WAF > Rate limiting rules', `// Action: Block for 1 minute when one IP exceeds ${limit} requests per 1 minute`, '', cfl.join('\nor '));
    const cloudflare = cf.join('\n') + '\n';

    return { robots, nginx, apache, caddy, cloudflare, counts: { block: blocked.length, ratelimit: limited.length }, savings: estimateSavings(result, decisions, limit) };
  }

  // ---------------------------------------------------------------------------
  // Formatting helpers (shared with UI)
  // ---------------------------------------------------------------------------
  function fmtBytes(b) {
    if (b >= 1e12) return (b / 1e12).toFixed(2) + ' TB';
    if (b >= 1e9) return (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + ' GB';
    if (b >= 1e6) return (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' MB';
    if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
    return Math.round(b) + ' B';
  }
  function fmtInt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pct(x) {
    if (x === 0) return '0%';
    if (x < 0.001) return '<0.1%';
    return (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
  }

  const api = {
    CATEGORIES, CAT_BY_ID, SIGNATURES, POLICIES,
    parseLine, parseClf, parseJson, classify, prefixOf, inCidr,
    parseRobots, rulesFor, isAllowed,
    createAnalyzer, applyRobots, dailyByCategory, recommend, buildRules, estimateSavings,
    fmtBytes, fmtInt, pct,
    analyzeText(text, opts) {
      const an = createAnalyzer();
      for (const line of String(text).split(/\r?\n/)) an.addLine(line);
      return an.finish(opts);
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CrawlLedger = api;
})(typeof window !== 'undefined' ? window : globalThis);
