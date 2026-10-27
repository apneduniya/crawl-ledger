// Shared helpers for the Pages Functions. The analysis engine is the same file the browser uses.
// analyzer.js is a UMD-style script: bundlers expose it as CommonJS (default export) or it sets globalThis.CrawlLedger.
import * as analyzer from '../public/js/analyzer.js';

export const CL = (analyzer && analyzer.default && analyzer.default.createAnalyzer ? analyzer.default : null) || globalThis.CrawlLedger;

export const REPORT_TTL = 60 * 60 * 24 * 180; // saved reports expire after 180 days
export const MAX_REPORT_BYTES = 1_000_000;
export const ID_RE = /^[A-Za-z0-9]{10}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
export function error(status, message, extra) {
  return json({ error: message, ...(extra || {}) }, status);
}

export function randomString(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}
export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function requireKV(env) {
  if (!env.KV) throw Object.assign(new Error('Storage is not configured on this deployment.'), { status: 503 });
  return env.KV;
}

// Fixed-window limiter keyed on a hash of the client IP. KV is eventually consistent, so this is
// a brake on abuse rather than an exact quota.
export async function rateLimited(env, request, bucket, perHour) {
  if (!env.KV) return false;
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const hour = Math.floor(Date.now() / 3600000);
  const key = `rl:${bucket}:${hour}:${(await sha256((env.HASH_SALT || '') + ip)).slice(0, 24)}`;
  const n = parseInt((await env.KV.get(key)) || '0', 10);
  if (n >= perHour) return true;
  await env.KV.put(key, String(n + 1), { expirationTtl: 3700 });
  return false;
}

const ACTIONS = new Set(['allow', 'ratelimit', 'block']);
const SOURCES = new Set(['sample', 'file', 'paste', 'api']);

// Validates the user-editable part of a report. `snapshot` is used to check override keys.
export function cleanSettings(input, snapshot) {
  const s = input && typeof input === 'object' ? input : {};
  const out = {};
  const title = typeof s.title === 'string' ? s.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (title.length > 80) throw badRequest('Title must be 80 characters or fewer.');
  out.title = title || 'Untitled crawler report';
  out.policy = s.policy === undefined ? 'balanced' : s.policy;
  if (!CL.POLICIES[out.policy]) throw badRequest(`Policy must be one of: ${Object.keys(CL.POLICIES).join(', ')}.`);
  out.rateLimit = s.rateLimit === undefined ? 30 : Number(s.rateLimit);
  if (!Number.isInteger(out.rateLimit) || out.rateLimit < 1 || out.rateLimit > 600) throw badRequest('Rate limit must be a whole number from 1 to 600 requests per minute.');
  out.robotsTxt = s.robotsTxt === undefined || s.robotsTxt === null ? '' : s.robotsTxt;
  if (typeof out.robotsTxt !== 'string' || out.robotsTxt.length > 20000) throw badRequest('robots.txt must be text of at most 20,000 characters.');
  out.source = SOURCES.has(s.source) ? s.source : 'paste';
  out.overrides = {};
  const keys = new Set(snapshot.agents.filter(a => !a.human).map(a => a.key));
  if (s.overrides !== undefined && s.overrides !== null) {
    if (typeof s.overrides !== 'object' || Array.isArray(s.overrides)) throw badRequest('Overrides must be an object of client key to action.');
    for (const [k, v] of Object.entries(s.overrides)) {
      if (!keys.has(k)) continue; // ignore stale keys rather than failing the whole save
      if (!ACTIONS.has(v)) throw badRequest(`Override for "${k.slice(0, 60)}" must be allow, ratelimit or block.`);
      out.overrides[k] = v;
    }
  }
  return out;
}

export function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

export async function readJson(request, limit) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > limit) throw Object.assign(new Error(`Request is too large (limit ${Math.round(limit / 1000)} KB).`), { status: 413 });
  const text = await request.text();
  if (text.length > limit) throw Object.assign(new Error(`Request is too large (limit ${Math.round(limit / 1000)} KB).`), { status: 413 });
  try { return JSON.parse(text); } catch { throw badRequest('Body must be valid JSON.'); }
}

export async function loadReport(env, id) {
  if (!ID_RE.test(id || '')) return null;
  const raw = await requireKV(env).get('report:' + id);
  return raw ? JSON.parse(raw) : null;
}

export async function saveNewReport(env, snapshot, settings) {
  const kv = requireKV(env);
  const id = randomString(10);
  const editToken = randomString(32);
  const now = new Date().toISOString();
  const record = { id, created: now, updated: now, settings, snapshot, tokenHash: await sha256(editToken) };
  await kv.put('report:' + id, JSON.stringify(record), { expirationTtl: REPORT_TTL });
  return { record, editToken };
}

export async function checkToken(request, record) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : request.headers.get('x-edit-token') || '';
  if (!token) return false;
  return safeEqual(await sha256(token), record.tokenHash);
}

// What the public sees: everything but the edit-token hash.
export function publicReport(record) {
  const { tokenHash, ...rest } = record;
  return rest;
}

export function withErrors(fn) {
  return async ctx => {
    try { return await fn(ctx); } catch (e) {
      if (e && e.status) return error(e.status, e.message);
      console.error(e);
      return error(500, 'Something went wrong on our side. Please try again.');
    }
  };
}

// Decisions + rules for a result, applying a policy and any manual overrides.
export function decide(result, settings) {
  const decisions = new Map(), suggestions = new Map();
  for (const a of result.agents) {
    const s = CL.recommend(a, settings.policy, { rateLimit: settings.rateLimit });
    suggestions.set(a.key, s);
    decisions.set(a.key, a.human ? 'allow' : (settings.overrides && settings.overrides[a.key]) || s.action);
  }
  const rules = CL.buildRules(result, decisions, { rateLimit: settings.rateLimit, robotsTxt: settings.robotsTxt });
  return { decisions, suggestions, rules };
}
