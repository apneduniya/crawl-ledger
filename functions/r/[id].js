// GET /r/:id — the dashboard page with a saved report embedded, so it renders without a second request.
import { loadReport, publicReport, ID_RE } from '../_lib.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function onRequestGet({ request, env, params }) {
  const page = await env.ASSETS.fetch(new URL('/', request.url));
  let html = await page.text();
  let record = null, status = 200, payload;
  try {
    record = ID_RE.test(params.id) ? await loadReport(env, params.id) : null;
    payload = record ? { report: publicReport(record) } : { missing: true };
    if (!record) status = 404;
  } catch (e) {
    console.error(e);
    payload = { failed: true };
    status = 503;
  }
  const data = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16));
  const title = record ? `${record.settings.title} · Crawl Ledger report` : 'Report not found · Crawl Ledger';
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace('<script src="/js/analyzer.js"></script>', `<script id="report-data" type="application/json">${data}</script>\n  <script src="/js/analyzer.js"></script>`);
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' },
  });
}
