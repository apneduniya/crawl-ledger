// GET    /api/reports/:id — public read of a saved report
// PUT    /api/reports/:id — update title/policy/rate limit/overrides (needs the edit token)
// DELETE /api/reports/:id — delete (needs the edit token)
import { json, error, readJson, loadReport, checkToken, cleanSettings, publicReport, requireKV, withErrors, REPORT_TTL } from '../../_lib.js';

async function load(env, params) {
  const record = await loadReport(env, params.id);
  if (!record) throw Object.assign(new Error('No report with that link. It may have been deleted or expired.'), { status: 404 });
  return record;
}

export const onRequestGet = withErrors(async ({ env, params }) => json(publicReport(await load(env, params))));

export const onRequestPut = withErrors(async ({ request, env, params }) => {
  const record = await load(env, params);
  if (!(await checkToken(request, record))) return error(403, 'This browser does not hold the edit token for this report.');
  const body = await readJson(request, 40000);
  record.settings = cleanSettings({ ...record.settings, ...body, source: record.settings.source }, record.snapshot);
  record.updated = new Date().toISOString();
  await requireKV(env).put('report:' + record.id, JSON.stringify(record), { expirationTtl: REPORT_TTL });
  return json({ id: record.id, updated: record.updated, settings: record.settings });
});

export const onRequestDelete = withErrors(async ({ request, env, params }) => {
  const record = await load(env, params);
  if (!(await checkToken(request, record))) return error(403, 'This browser does not hold the edit token for this report.');
  await requireKV(env).delete('report:' + record.id);
  return json({ deleted: record.id });
});

export const onRequest = () => error(405, 'Use GET, PUT or DELETE.');
