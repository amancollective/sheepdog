import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sheepdog-'));
export const NOW = Date.parse('2027-01-04T15:00:00Z'); // a Monday afternoon

/** A pretend Resend: records every email. */
export function fakeMail({ fail = false } = {}) {
  const sent = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    if (fail) return { ok: false, status: 422, text: async () => 'domain not verified' };
    sent.push({ url, auth: init.headers.Authorization, to: body.to[0], subject: body.subject, text: body.text, replyTo: body.reply_to });
    return { ok: true, status: 200, json: async () => ({ id: 'x' }), text: async () => '' };
  };
  f.sent = sent;
  return f;
}

export const MAIL_ENV = { SHEEPDOG_EMAIL_PROVIDER: 'resend', SHEEPDOG_EMAIL_KEY: 're_test', SHEEPDOG_EMAIL_FROM: 'Books <books@firm.test>', SHEEPDOG_PUBLIC_URL: 'https://docs.firm.test' };

export async function start(env = {}, { dataDir = tmpDir(), clock = { t: NOW }, fetch: doFetch } = {}) {
  const server = createServer({ env, dataDir, log: () => {}, now: () => clock.t, fetch: doFetch, schedule: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (p, { method = 'GET', body, headers = {}, raw } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(method !== 'GET' ? { 'X-Sheepdog': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
  const json = async (p, o) => (await call(p, o)).json();
  /** Uploads a file the way the client page does. */
  const upload = (token, itemId, name, data, type = 'application/pdf') => fetch(`${base}/api/portal/${token}/items/${itemId}/files`, { method: 'PUT', headers: { 'X-Sheepdog': '1', 'X-Filename': encodeURIComponent(name), 'Content-Type': type }, body: data });
  return { server, base, call, json, upload, clock, dataDir, signOut: () => { cookie = ''; }, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

export const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
