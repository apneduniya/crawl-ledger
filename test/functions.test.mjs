// Exercises every Pages Function handler with an in-memory KV and a file-backed ASSETS binding.
// Run: node test/functions.test.mjs
import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import * as reports from '../functions/api/reports.js';
import * as reportById from '../functions/api/reports/[id].js';
import * as analyze from '../functions/api/analyze.js';
import * as sharePage from '../functions/r/[id].js';

const require = createRequire(import.meta.url);
const CL = require('../public/js/analyzer.js');
const S = require('../public/js/sample.js');

function memoryKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}
const env = {
  KV: memoryKV(), HASH_SALT: 'test',
  ASSETS: { fetch: async () => new Response(await readFile(new URL('../public/index.html', import.meta.url), 'utf8')) },
};
const BASE = 'http://localhost:8788';
const req = (method, path, body, headers = {}) => new Request(BASE + path, {
  method, headers: { 'cf-connecting-ip': '192.0.2.1', ...headers },
  body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
});

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

const sampleText = S.generate();
const result = CL.analyzeText(sampleText, { robotsTxt: S.SAMPLE_ROBOTS });
const snapshot = CL.toSnapshot(result);
let saved;

await test('POST /api/reports saves a snapshot', async () => {
  const blocked = result.agents.find(a => a.cat === 'search');
  const res = await reports.onRequestPost({ request: req('POST', '/api/reports', { snapshot, settings: { title: 'Sample audit', policy: 'no-ai', rateLimit: 40, robotsTxt: S.SAMPLE_ROBOTS, overrides: { [blocked.key]: 'block', 'not-a-key': 'block' }, source: 'sample' } }), env });
  assert.strictEqual(res.status, 201);
  saved = await res.json();
  assert.match(saved.id, /^[A-Za-z0-9]{10}$/);
  assert.strictEqual(saved.url, `${BASE}/r/${saved.id}`);
  assert.strictEqual(saved.editToken.length, 32);
  const stored = JSON.parse(env.KV.m.get('report:' + saved.id));
  assert.deepStrictEqual(Object.keys(stored.settings.overrides), [blocked.key], 'unknown override keys dropped');
  assert.ok(!JSON.stringify(stored).includes(saved.editToken), 'token stored only as a hash');
});

await test('POST /api/reports validates input', async () => {
  const cases = [
    [{ snapshot: { v: 9 } }, 400, /invalid report/],
    [{ snapshot, settings: { policy: 'nuke' } }, 400, /Policy/],
    [{ snapshot, settings: { rateLimit: 0 } }, 400, /Rate limit/],
    [{ snapshot, settings: { title: 'x'.repeat(81) } }, 400, /Title/],
    [{ snapshot, settings: { overrides: { [snapshot.agents[1].key]: 'explode' } } }, 400, /Override/],
  ];
  for (const [body, status, re] of cases) {
    const res = await reports.onRequestPost({ request: req('POST', '/api/reports', body), env });
    assert.strictEqual(res.status, status);
    assert.match((await res.json()).error, re);
  }
  const res = await reports.onRequestPost({ request: req('POST', '/api/reports', '{oops'), env });
  assert.strictEqual(res.status, 400);
  const big = await reports.onRequestPost({ request: req('POST', '/api/reports', 'x'.repeat(1_000_001)), env });
  assert.strictEqual(big.status, 413);
  assert.strictEqual(reports.onRequest().status, 405);
});

await test('GET /api/reports/:id returns the public record', async () => {
  const res = await reportById.onRequestGet({ request: req('GET', '/api/reports/' + saved.id), env, params: { id: saved.id } });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.settings.title, 'Sample audit');
  assert.ok(!('tokenHash' in body));
  assert.ok(CL.validateSnapshot(body.snapshot));
  const miss = await reportById.onRequestGet({ request: req('GET', '/api/reports/AAAAAAAAAA'), env, params: { id: 'AAAAAAAAAA' } });
  assert.strictEqual(miss.status, 404);
  const bad = await reportById.onRequestGet({ request: req('GET', '/api/reports/..'), env, params: { id: '../x' } });
  assert.strictEqual(bad.status, 404);
});

await test('PUT /api/reports/:id needs the token and validates', async () => {
  const p = { params: { id: saved.id }, env };
  let res = await reportById.onRequestPut({ ...p, request: req('PUT', '/api/reports/' + saved.id, { policy: 'bandwidth' }) });
  assert.strictEqual(res.status, 403);
  res = await reportById.onRequestPut({ ...p, request: req('PUT', '/api/reports/' + saved.id, { policy: 'bandwidth' }, { authorization: 'Bearer wrong' }) });
  assert.strictEqual(res.status, 403);
  const auth = { authorization: 'Bearer ' + saved.editToken };
  res = await reportById.onRequestPut({ ...p, request: req('PUT', '/api/reports/' + saved.id, { rateLimit: 9999 }, auth) });
  assert.strictEqual(res.status, 400);
  res = await reportById.onRequestPut({ ...p, request: req('PUT', '/api/reports/' + saved.id, { policy: 'bandwidth', rateLimit: 20, overrides: {} }, auth) });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.settings.policy, 'bandwidth');
  assert.strictEqual(body.settings.title, 'Sample audit', 'title kept');
  assert.strictEqual(body.settings.robotsTxt, S.SAMPLE_ROBOTS, 'robots kept');
});

await test('GET /r/:id embeds the report in the page', async () => {
  let res = await sharePage.onRequestGet({ request: req('GET', '/r/' + saved.id), env, params: { id: saved.id } });
  assert.strictEqual(res.status, 200);
  let html = await res.text();
  assert.match(html, /<title>Sample audit · Crawl Ledger report<\/title>/);
  const m = html.match(/<script id="report-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'payload embedded');
  assert.strictEqual(JSON.parse(m[1]).report.id, saved.id);
  assert.match(html, /noindex/);
  res = await sharePage.onRequestGet({ request: req('GET', '/r/nope'), env, params: { id: 'nope' } });
  assert.strictEqual(res.status, 404);
  html = await res.text();
  assert.match(html, /"missing":true/);
});

await test('titles cannot break out of the page', async () => {
  const res = await reports.onRequestPost({ request: req('POST', '/api/reports', { snapshot, settings: { title: '</script><img src=x onerror=alert(1)>' } }), env });
  const { id } = await res.json();
  const html = await (await sharePage.onRequestGet({ request: req('GET', '/r/' + id), env, params: { id } })).text();
  assert.ok(!html.includes('<img src=x'), 'no raw markup');
  assert.strictEqual((html.match(/<\/script>/g) || []).length, 4, 'only the page\'s own script tags close');
});

await test('DELETE /api/reports/:id', async () => {
  const p = { params: { id: saved.id }, env };
  let res = await reportById.onRequestDelete({ ...p, request: req('DELETE', '/api/reports/' + saved.id) });
  assert.strictEqual(res.status, 403);
  res = await reportById.onRequestDelete({ ...p, request: req('DELETE', '/api/reports/' + saved.id, undefined, { authorization: 'Bearer ' + saved.editToken }) });
  assert.strictEqual(res.status, 200);
  res = await reportById.onRequestGet({ ...p, request: req('GET', '/api/reports/' + saved.id) });
  assert.strictEqual(res.status, 404);
});

await test('POST /api/analyze: JSON, gzip, text and save', async () => {
  let res = await analyze.onRequestPost({ request: req('POST', '/api/analyze?policy=no-ai', sampleText), env });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.totals.requests, result.totalReq);
  assert.strictEqual(body.totals.bytes, result.totalBytes);
  assert.ok(body.clients.length > 10 && body.clients[0].action);
  assert.ok(body.rules.nginx.includes('map $http_user_agent'));
  assert.strictEqual(body.report, null);

  res = await analyze.onRequestPost({ request: req('POST', '/api/analyze?save=1&title=Gz%20test&rate=25', new Uint8Array(gzipSync(sampleText))), env });
  assert.strictEqual(res.status, 201);
  const saved2 = await res.json();
  assert.strictEqual(saved2.totals.requests, result.totalReq, 'gzip body decoded');
  assert.strictEqual(saved2.rateLimit, 25);
  assert.ok(env.KV.m.has('report:' + saved2.report.id));

  res = await analyze.onRequestPost({ request: req('POST', '/api/analyze?format=text', sampleText.split('\n').slice(0, 2000).join('\n')), env });
  const text = await res.text();
  assert.match(res.headers.get('content-type'), /text\/plain/);
  assert.match(text, /CLIENT\s+TYPE\s+BANDWIDTH/);
});

await test('POST /api/analyze rejects bad input', async () => {
  const cases = [
    ['/api/analyze', '', 400, /request body/],
    ['/api/analyze', 'hello\nworld\n', 400, /looked like an access log/],
    ['/api/analyze?format=xml', sampleText.slice(0, 2000), 400, /format/],
    ['/api/analyze?policy=nope', sampleText.slice(0, 2000), 400, /Policy/],
  ];
  for (const [path, body, status, re] of cases) {
    const res = await analyze.onRequestPost({ request: req('POST', path, body), env });
    assert.strictEqual(res.status, status, path);
    assert.match((await res.json()).error, re);
  }
  assert.strictEqual(analyze.onRequest().status, 405);
});

await test('rate limiter answers 429 after the hourly budget', async () => {
  const e2 = { ...env, KV: memoryKV() };
  let last;
  for (let i = 0; i < 31; i++) last = await reports.onRequestPost({ request: req('POST', '/api/reports', { snapshot }, { 'cf-connecting-ip': '198.51.100.7' }), env: e2 });
  assert.strictEqual(last.status, 429);
});

await test('missing KV binding degrades to 503', async () => {
  const res = await reports.onRequestPost({ request: req('POST', '/api/reports', { snapshot }), env: { HASH_SALT: 'x' } });
  assert.strictEqual(res.status, 503);
});

console.log(`\n${passed} function tests passed`);
