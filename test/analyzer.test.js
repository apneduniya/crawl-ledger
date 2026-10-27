// Unit tests for the analysis engine. Run: node test/analyzer.test.js
const assert = require('assert');
const CL = require('../public/js/analyzer.js');
const S = require('../public/js/sample.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('parses combined log format', () => {
  const r = CL.parseLine('66.249.66.1 - - [21/Oct/2026:08:04:11 +0000] "GET /models/x?y=1 HTTP/1.1" 200 4821 "-" "Mozilla/5.0 (compatible; Googlebot/2.1)"');
  assert.deepStrictEqual([r.ip, r.day, r.minute, r.method, r.path, r.status, r.bytes], ['66.249.66.1', '2026-10-21', '2026-10-21T08:04', 'GET', '/models/x?y=1', 200, 4821]);
  assert.ok(r.ua.includes('Googlebot'));
});

test('parses common log format without referrer/UA and "-" bytes', () => {
  const r = CL.parseLine('192.0.2.1 - - [01/Jan/2026:00:00:00 +0000] "HEAD / HTTP/1.1" 304 -');
  assert.strictEqual(r.bytes, 0);
  assert.strictEqual(r.ua, '');
});

test('parses Caddy JSON lines', () => {
  const r = CL.parseLine(JSON.stringify({ ts: 1792540800.5, request: { remote_ip: '192.0.2.9', method: 'GET', uri: '/a.zip', headers: { 'User-Agent': ['GPTBot/1.2'] } }, status: 200, size: 5000000 }));
  assert.strictEqual(r.ip, '192.0.2.9');
  assert.strictEqual(r.ua, 'GPTBot/1.2');
  assert.strictEqual(r.bytes, 5000000);
  assert.strictEqual(r.day, '2026-10-21');
});

test('rejects garbage', () => {
  assert.strictEqual(CL.parseLine('hello world'), null);
  assert.strictEqual(CL.parseLine('{not json'), null);
});

test('classifies known agents, spoofs, browsers and scripts', () => {
  assert.strictEqual(CL.classify('Mozilla/5.0 (compatible; Googlebot/2.1)', '66.249.66.10').cat, 'search');
  const spoof = CL.classify('Mozilla/5.0 (compatible; Googlebot/2.1)', '198.51.100.3');
  assert.strictEqual(spoof.cat, 'suspicious');
  assert.strictEqual(spoof.verified, 'failed');
  assert.strictEqual(CL.classify('CCBot/2.0', '1.2.3.4').cat, 'ai-training');
  assert.strictEqual(CL.classify('python-requests/2.32.3', '1.2.3.4').cat, 'scripts');
  assert.strictEqual(CL.classify('-', '1.2.3.4').key, 'no-ua');
  assert.strictEqual(CL.classify('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', '100.64.1.9').key, 'h:100.64.1.0/24');
  assert.strictEqual(CL.classify('FancyNewCrawler/0.3 (+https://x.example)', '1.2.3.4').cat, 'other');
});

test('network prefixes for IPv4 and IPv6', () => {
  assert.strictEqual(CL.prefixOf('203.0.113.77'), '203.0.113.0/24');
  assert.strictEqual(CL.prefixOf('2001:db8:abc:1::5'), '2001:db8:abc::/48');
  assert.ok(CL.inCidr('66.249.79.1', '66.249.64.0/19'));
  assert.ok(!CL.inCidr('66.249.96.1', '66.249.64.0/19'));
});

test('robots.txt matching follows longest-match rules', () => {
  const g = CL.parseRobots('User-agent: *\nDisallow: /download/\nAllow: /download/free/\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: X\nDisallow: /*.zip$');
  const star = CL.rulesFor(g, 'SomeBot');
  assert.ok(!CL.isAllowed(star, '/download/a.zip'));
  assert.ok(CL.isAllowed(star, '/download/free/a.zip'));
  assert.ok(CL.isAllowed(star, '/models/a'));
  assert.ok(!CL.isAllowed(CL.rulesFor(g, 'CCBot'), '/models/a'));
  assert.ok(CL.isAllowed(CL.rulesFor(g, 'GPTBot'), '/robots.txt'));
  const x = CL.rulesFor(g, 'X');
  assert.ok(!CL.isAllowed(x, '/a.zip'));
  assert.ok(CL.isAllowed(x, '/a.zip?v=2'));
});

const sample = CL.analyzeText(S.generate(), { robotsTxt: S.SAMPLE_ROBOTS });
const by = name => sample.agents.find(a => a.name === name);

test('sample parses cleanly and totals add up', () => {
  assert.strictEqual(sample.stats.skipped, 0);
  assert.strictEqual(sample.days.length, 14);
  assert.strictEqual(sample.agents.reduce((s, a) => s + a.requests, 0), sample.stats.parsed);
  assert.ok(Math.abs(sample.agents.reduce((s, a) => s + a.share, 0) - 1) < 1e-9);
});

test('sample: disguised scraper is flagged, humans are not', () => {
  const scraper = by('Browser-like client 203.0.113.0/24');
  assert.ok(scraper, 'scraper flagged');
  assert.strictEqual(scraper.cat, 'suspicious');
  assert.ok(by('Human visitors').prefixCount > 500);
  assert.ok(!sample.agents.some(a => a.cat === 'suspicious' && a.name.startsWith('Browser-like client 100.')), 'no human network flagged');
});

test('sample: robots.txt compliance is measured', () => {
  assert.strictEqual(by('GPTBot').violations, 0);
  assert.strictEqual(by('Googlebot').violations, 0);
  assert.ok(by('Bytespider').violations > 0);
  assert.ok(by('Googlebot (unverified IP)').violations > 0);
});

test('recommendations and rules', () => {
  const decisions = new Map();
  for (const a of sample.agents) decisions.set(a.key, CL.recommend(a, 'balanced', { rateLimit: 30 }).action);
  assert.strictEqual(decisions.get('human'), 'allow');
  assert.strictEqual(decisions.get('Googlebot'), 'allow');
  assert.strictEqual(decisions.get('Bytespider'), 'block');
  assert.strictEqual(decisions.get('net:203.0.113.0/24'), 'block');
  const rules = CL.buildRules(sample, decisions, { rateLimit: 30, robotsTxt: S.SAMPLE_ROBOTS });
  assert.ok(rules.nginx.includes('~*Bytespider  1;'));
  assert.ok(rules.nginx.includes('203.0.113.0/24  1;'));
  assert.ok(rules.nginx.includes('limit_req_zone $crawl_rl_agent'));
  assert.ok(!/~\*Googlebot\s/.test(rules.nginx), 'never blocks the real Googlebot by UA');
  assert.ok(rules.robots.includes('User-agent: Google-Extended'));
  assert.ok(rules.apache.includes('RewriteRule .* - [F,L]'));
  assert.ok(rules.cloudflare.includes('ip.src in {'));
  assert.ok(rules.savings.share > 0.8 && rules.savings.share <= 1);
  // Rate-limit savings shrink as the limit grows
  const rl = new Map([[ 'net:203.0.113.0/24', 'ratelimit' ]]);
  assert.ok(CL.estimateSavings(sample, rl, 5).total > CL.estimateSavings(sample, rl, 50).total);
});

test('log-supplied strings cannot break out of generated configs', () => {
  const r = CL.analyzeText('192.0.2.1 - - [21/Oct/2026:08:04:11 +0000] "GET / HTTP/1.1" 200 2000000000 "-" "evil\\"bot; rm -rf /"');
  const a = r.agents[0];
  const rules = CL.buildRules(r, new Map([[a.key, 'block']]), { rateLimit: 30 });
  for (const k of ['nginx', 'apache', 'caddy', 'cloudflare', 'robots']) assert.ok(!/evil[\\"]/.test(rules[k].split('\n').filter(l => !/^\s*(#|\/\/)/.test(l)).map(l => l.replace(/#.*$/, '')).join('\n')), k + ' contains raw quote');
  assert.ok(rules.nginx.includes('~*evilbot'));
});

console.log(`\n${passed} tests passed`);
