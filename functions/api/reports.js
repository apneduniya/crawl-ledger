// POST /api/reports — save a snapshot (built in the browser) and get a share link plus an edit token.
import { CL, json, readJson, cleanSettings, saveNewReport, rateLimited, error, withErrors, MAX_REPORT_BYTES, badRequest } from '../_lib.js';

export const onRequestPost = withErrors(async ({ request, env }) => {
  const body = await readJson(request, MAX_REPORT_BYTES);
  try { CL.validateSnapshot(body.snapshot); } catch (e) { throw badRequest(e.message); }
  const settings = cleanSettings(body.settings, body.snapshot);
  if (await rateLimited(env, request, 'save', 30)) return error(429, 'Too many reports saved from your network this hour. Try again later.');
  const { record, editToken } = await saveNewReport(env, body.snapshot, settings);
  const url = new URL('/r/' + record.id, request.url).toString();
  return json({ id: record.id, url, editToken, created: record.created }, 201);
});

export const onRequest = () => error(405, 'Use POST to save a report.');
