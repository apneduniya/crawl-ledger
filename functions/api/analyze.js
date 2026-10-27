// POST /api/analyze — send a raw access log (plain or gzip) and get the audit back.
//   ?policy=balanced|no-ai|bandwidth  ?rate=30  ?save=1  ?title=...  ?format=json|text
// The log is processed in memory and discarded; only an aggregated snapshot is stored when save=1.
import { CL, json, error, cleanSettings, saveNewReport, rateLimited, withErrors, decide, badRequest } from '../_lib.js';

const MAX_UPLOAD = 32 * 1024 * 1024;    // compressed or plain bytes accepted
const MAX_TEXT = 64 * 1024 * 1024;      // decompressed bytes processed
const MAX_LINES = 150000;

async function readLog(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_UPLOAD) throw Object.assign(new Error(`Log is larger than ${MAX_UPLOAD / 1048576} MB. Send the last part (e.g. tail -n 100000) or gzip it, or use the in-browser analyser, which has no size limit.`), { status: 413 });
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length > MAX_UPLOAD) throw Object.assign(new Error(`Log is larger than ${MAX_UPLOAD / 1048576} MB.`), { status: 413 });
  if (!buf.length) throw badRequest('Send the log as the request body, e.g. curl --data-binary @access.log');
  let stream = new Blob([buf]).stream();
  if (buf[0] === 0x1f && buf[1] === 0x8b) stream = stream.pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  return reader;
}

export const onRequestPost = withErrors(async ({ request, env }) => {
  const q = new URL(request.url).searchParams;
  const format = q.get('format') || 'json';
  if (format !== 'json' && format !== 'text') throw badRequest('format must be json or text.');
  const save = q.get('save') === '1' || q.get('save') === 'true';
  if (await rateLimited(env, request, 'analyze', 60)) return error(429, 'Too many analyses from your network this hour. Try again later.');

  const reader = await readLog(request);
  const an = CL.createAnalyzer();
  let rest = '', seen = 0, truncated = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += value.length;
      const parts = (rest + value).split('\n');
      rest = parts.pop();
      for (const l of parts) {
        if (an.stats.lines >= MAX_LINES) { truncated = true; break; }
        an.addLine(l);
      }
      if (truncated || seen > MAX_TEXT) { truncated = true; await reader.cancel(); break; }
    }
  } catch (e) {
    throw badRequest('Could not read the body. If it is gzip, make sure the whole file was sent.');
  }
  if (rest && !truncated) an.addLine(rest);
  if (!an.stats.parsed) {
    throw badRequest(`None of the ${an.stats.lines} lines looked like an access log line. Expected Apache/nginx combined format or JSON lines.`,
    );
  }

  const settings = cleanSettings({
    title: q.get('title') || undefined, policy: q.get('policy') || undefined,
    rateLimit: q.get('rate') ? Number(q.get('rate')) : undefined, source: 'api',
  }, { agents: [] });
  const result = an.finish({});
  if (!q.get('rate')) settings.rateLimit = Math.max(10, Math.min(120, Math.ceil(result.humanP95 * 2)));
  const { decisions, suggestions, rules } = decide(result, settings);

  let report = null;
  if (save) {
    const { record, editToken } = await saveNewReport(env, CL.toSnapshot(result), settings);
    report = { id: record.id, url: new URL('/r/' + record.id, request.url).toString(), editToken };
  }

  const bots = result.agents.filter(a => !a.human);
  const botBytes = bots.reduce((s, a) => s + a.bytes, 0);
  const out = {
    period: { from: result.firstDay, to: result.lastDay, days: result.days.length },
    lines: { read: an.stats.lines, parsed: an.stats.parsed, skipped: an.stats.skipped, truncated },
    totals: { requests: result.totalReq, bytes: result.totalBytes, botBytes, botShare: result.totalBytes ? +(botBytes / result.totalBytes).toFixed(4) : 0 },
    policy: settings.policy, rateLimit: settings.rateLimit,
    clients: result.agents.slice(0, 60).map(a => ({
      name: a.name, operator: a.op, type: CL.CAT_BY_ID[a.cat].label, requests: a.requests, bytes: a.bytes,
      share: +a.share.toFixed(4), peakPerMinute: a.peakRpm, networks: a.human ? a.prefixCount : a.prefixes.length,
      action: decisions.get(a.key), why: suggestions.get(a.key).why,
    })),
    savings: rules.savings,
    rules: { robots: rules.robots, nginx: rules.nginx, apache: rules.apache, caddy: rules.caddy, cloudflare: rules.cloudflare },
    report,
  };
  if (format === 'json') return json(out, report ? 201 : 200);
  return new Response(asText(out), { status: report ? 201 : 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
});

function asText(o) {
  const { fmtBytes, fmtInt, pct } = CL;
  const pad = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s)).padEnd(n);
  const L = [];
  L.push(`Crawl Ledger audit, ${o.period.from} to ${o.period.to} (${o.period.days} day${o.period.days === 1 ? '' : 's'})`);
  L.push(`${fmtInt(o.lines.parsed)} requests read${o.lines.skipped ? `, ${fmtInt(o.lines.skipped)} lines skipped` : ''}${o.lines.truncated ? ' (input truncated)' : ''}`);
  L.push(`${fmtBytes(o.totals.bytes)} served, ${pct(o.totals.botShare)} of it to bots and scripts`);
  L.push('');
  L.push(pad('CLIENT', 34) + pad('TYPE', 28) + 'BANDWIDTH'.padStart(11) + 'SHARE'.padStart(8) + '  ACTION');
  for (const c of o.clients.slice(0, 25)) {
    L.push(pad(c.name, 34) + pad(c.type, 28) + fmtBytes(c.bytes).padStart(11) + pct(c.share).padStart(8) + '  ' + c.action);
  }
  L.push('');
  L.push(`Policy "${o.policy}", rate limit ${o.rateLimit}/min: ${fmtBytes(o.savings.total)} (${pct(o.savings.share)}) would not have been served.`);
  if (o.report) L.push('', `Full report: ${o.report.url}`, `Edit token (keep it to change or delete the report): ${o.report.editToken}`);
  else L.push('', 'Add ?save=1 to get a shareable report with all the rule formats.');
  L.push('', '--- nginx ---', o.rules.nginx);
  return L.join('\n') + '\n';
}

export const onRequest = () => error(405, 'POST your access log as the request body, e.g. curl --data-binary @access.log');
