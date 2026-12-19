// Runs Sheepdog.
//   /app/        your firm's dashboard: clients, requests, files and reminders
//   /c/<link>    a client's private upload page (no account needed)
// Settings:
//   PORT, HOST                 where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   SHEEPDOG_PASSWORD          your dashboard password (needed when not on your own computer)
//   SHEEPDOG_PUBLIC_URL        the address clients use, like https://docs.yourfirm.com (for links in emails)
//   SHEEPDOG_EMAIL_PROVIDER    resend or postmark, to send requests and reminders
//   SHEEPDOG_EMAIL_KEY         that service's API key
//   SHEEPDOG_EMAIL_FROM        the address emails come from, verified with that service
//   SHEEPDOG_DATA_DIR          where everything is kept, uploads included (default ./data)
//   SHEEPDOG_TRUST_PROXY       set to 1 behind a proxy such as Render's
//   SHEEPDOG_SECRET            signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError } from './src/store.js';
import { reminderDue, writeEmail, localNow } from './src/reminders.js';
import { makeMailer } from './src/email.js';
import { checkUpload, safeName, looksDangerous, MAX_BYTES } from './src/files.js';
import { zip } from './src/zip.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'portal', 'shared', 'fonts', 'logo.svg', 'logo-on-light.svg', 'favicon.svg'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch, schedule = true } = {}) {
  const dir = dataDir ?? env.SHEEPDOG_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.SHEEPDOG_PASSWORD || '';
  const trustProxy = env.SHEEPDOG_TRUST_PROXY === '1';
  const mail = makeMailer({ provider: env.SHEEPDOG_EMAIL_PROVIDER, key: env.SHEEPDOG_EMAIL_KEY, from: env.SHEEPDOG_EMAIL_FROM, fetch: doFetch });
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const portalLimit = limiter({ max: 120, windowMs: 60e3, now });
  const badLinkLimit = limiter({ max: 20, windowMs: 10 * 60e3, now });
  let publicUrl = (env.SHEEPDOG_PUBLIC_URL || store.config.publicUrl || '').replace(/\/+$/, '');

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => {
    const fwd = req.headers['x-forwarded-for'];
    return trustProxy ? String(fwd || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress;
  };
  const originOf = (req) => {
    const proto = trustProxy && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : req.socket.encrypted ? 'https' : 'http';
    const host = trustProxy && req.headers['x-forwarded-host'] ? String(req.headers['x-forwarded-host']).split(',')[0].trim() : req.headers.host;
    return host ? `${proto}://${host}` : '';
  };
  const isAdmin = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'admin' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readBody(req, max) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > max) throw new InputError(`That's too big. Files can be up to ${MAX_BYTES / 1048576} MB.`); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const b = await readBody(req, 100000);
    try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  const linkFor = (c) => `${publicUrl || 'http://localhost:8080'}/c/${c.token}`;

  /** Sends (or, with no email service, prepares) an email to a client, and logs it. */
  async function emailClient(c, kind, { items = c.items, reason } = {}) {
    const msg = writeEmail(kind, { firm: store.config.firm, client: c, items, link: linkFor(c), today: store.today(), reason });
    if (!c.email) return { ok: false, error: 'This client has no email address.', ...msg };
    if (!mail) return { ok: false, error: 'No email service is set up, so copy this email and send it yourself.', ...msg, to: c.email };
    try {
      await mail({ to: c.email, subject: msg.subject, text: msg.text, replyTo: store.config.firm.replyTo || undefined });
      store.addLog({ type: 'email', clientId: c.id, kind, to: c.email, subject: msg.subject, ok: true });
      return { ok: true, ...msg, to: c.email };
    } catch (e) {
      store.addLog({ type: 'email', clientId: c.id, kind, to: c.email, subject: msg.subject, ok: false, error: e.message });
      log(`Couldn't email ${c.email}: ${e.message}`);
      return { ok: false, error: `The email service refused it: ${e.message}`, ...msg };
    }
  }

  // Tell the firm about uploads, gathered into one email a few minutes after the last one.
  const pending = new Map();
  function noteUpload(c, item, file) {
    if (!store.config.firm.notify || !mail) return;
    const p = pending.get(c.id) ?? { files: [] };
    p.files.push(`${item.title}: ${file.name}`);
    clearTimeout(p.timer);
    p.timer = setTimeout(() => flushNotify(c.id), 3 * 60e3);
    p.timer.unref?.();
    pending.set(c.id, p);
  }
  async function flushNotify(cid) {
    const p = pending.get(cid);
    pending.delete(cid);
    const c = store.client(cid);
    if (!p || !c || !mail) return;
    clearTimeout(p.timer);
    const left = c.items.filter((i) => i.status === 'open').length;
    try {
      await mail({ to: store.config.firm.notify, subject: `${c.name} sent ${p.files.length} file${p.files.length === 1 ? '' : 's'}`, text: `${c.name} uploaded:\n\n${p.files.map((f) => `- ${f}`).join('\n')}\n\n${left ? `${left} request${left === 1 ? ' is' : 's are'} still waiting.` : 'Nothing else is waiting from them.'}\n` });
    } catch (e) { log(`Couldn't send the upload note: ${e.message}`); }
  }

  /** Once an hour or so: monthly requests, old files, and reminders after the firm's chosen hour. */
  async function tick() {
    const made = store.runMonthly();
    for (const m of made) store.addLog({ type: 'activity', clientId: m.client.id, text: `Added the monthly request "${m.item.title}".` });
    store.runRetention();
    const { hour } = localNow(now(), store.config.timezone);
    if (hour < store.config.reminders.hour) return [];
    const sent = [];
    for (const c of store.clients) {
      const kind = reminderDue({ client: c, items: c.items, sent: store.emailsFor(c.id), settings: store.config.reminders, today: store.today() });
      if (!kind || !mail) continue;
      const r = await emailClient(c, kind);
      sent.push({ client: c.name, kind, ok: r.ok });
    }
    return sent;
  }
  const timer = schedule ? setInterval(() => tick().catch(log), 15 * 60e3) : null;
  timer?.unref?.();

  const summary = (c) => {
    const today = store.today();
    const count = (s) => c.items.filter((i) => i.status === s).length;
    const open = c.items.filter((i) => i.status === 'open');
    const uploads = c.items.flatMap((i) => i.files.map((f) => f.at)).sort();
    return { id: c.id, name: c.name, contactName: c.contactName, email: c.email, paused: c.paused, archived: c.archived, open: open.length, overdue: open.filter((i) => i.dueDate && i.dueDate < today).length, received: count('received'), done: count('done'), notAvailable: count('not-available'), nextDue: open.map((i) => i.dueDate).filter(Boolean).sort()[0] ?? null, lastUploadAt: uploads.at(-1) ?? null };
  };
  const portalView = (c) => ({
    firm: { name: store.config.firm.name },
    client: { name: c.name, contactName: c.contactName },
    today: store.today(),
    maxMb: MAX_BYTES / 1048576,
    items: c.items.filter((i) => i.status !== 'done' || now() - Date.parse(i.doneAt ?? 0) < 30 * 86400000).map((i) => ({ id: i.id, title: i.title, note: i.note, dueDate: i.dueDate, status: i.status, clientNote: i.clientNote, firmNote: i.status === 'open' ? i.firmNote : '', files: i.files.map((f) => ({ id: f.id, name: f.name, size: f.size, at: f.at, removable: i.status !== 'done' && now() - Date.parse(f.at) < 24 * 3600e3 })) })),
  });

  async function portal(req, res, route) {
    const m = /^\/api\/portal\/([A-Za-z0-9_-]{30,64})(\/.*)?$/.exec(route);
    if (!m) return send(res, 404, { error: 'Not found.' });
    const ip = remoteOf(req);
    if (!portalLimit.take(ip)) return send(res, 429, { error: 'Too many requests. Wait a minute and try again.' });
    const c = store.clientByToken(m[1]);
    if (!c) {
      if (!badLinkLimit.take(ip)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
      return send(res, 404, { error: 'This link doesn\'t work any more. Ask your bookkeeper for a new one.' });
    }
    const sub = m[2] ?? '';
    const method = req.method;
    if (!sub && method === 'GET') return send(res, 200, portalView(c));
    if (method !== 'GET' && req.headers['x-sheepdog'] !== '1') return send(res, 403, { error: 'Please use the upload page.' });
    let x;
    if ((x = /^\/items\/([a-f0-9]{10})\/files$/.exec(sub)) && method === 'PUT') {
      const item = store.item(c, x[1]);
      if (!item) return send(res, 404, { error: 'That request isn\'t open any more.' });
      let raw = '';
      try { raw = decodeURIComponent(String(req.headers['x-filename'] ?? '')); } catch { /* use '' */ }
      const name = safeName(raw);
      const declared = Number(req.headers['content-length'] || 0);
      try { checkUpload(name, declared || 1); } catch (e) { return send(res, 400, { error: e.message }); }
      const data = await readBody(req, MAX_BYTES);
      try { checkUpload(name, data.length); } catch (e) { return send(res, 400, { error: e.message }); }
      if (looksDangerous(data)) return send(res, 400, { error: `"${name}" doesn't look like a document. Send a PDF, photo or spreadsheet.` });
      const file = store.addFile(c.id, item.id, { name, type: req.headers['content-type'], data });
      store.addLog({ type: 'activity', clientId: c.id, text: `Uploaded ${name} for "${item.title}".` });
      noteUpload(c, item, file);
      return send(res, 201, portalView(c));
    }
    if ((x = /^\/items\/([a-f0-9]{10})\/missing$/.exec(sub)) && method === 'POST') {
      const item = store.item(c, x[1]);
      if (!item || item.status === 'done') return send(res, 404, { error: 'That request isn\'t open any more.' });
      const b = await readJson(req);
      item.clientNote = String(b.note ?? '').trim().slice(0, 500);
      if (!item.clientNote) return send(res, 400, { error: 'Tell your bookkeeper why, in a few words.' });
      item.status = 'not-available';
      store.save();
      store.addLog({ type: 'activity', clientId: c.id, text: `Said they don't have "${item.title}": ${item.clientNote}` });
      return send(res, 200, portalView(c));
    }
    if (sub === '/other' && method === 'POST') {
      const b = await readJson(req);
      const title = String(b.title ?? '').trim();
      if (!title) return send(res, 400, { error: 'Say what you\'re sending, like "Receipts from the trade show".' });
      if (c.items.filter((i) => i.source === 'client' && i.status === 'open').length >= 10) return send(res, 400, { error: 'Upload to the ones you already added first.' });
      store.addItem(c.id, { title, source: 'client' });
      return send(res, 201, portalView(c));
    }
    if ((x = /^\/files\/([a-f0-9]{16})$/.exec(sub)) && method === 'DELETE') {
      if (!store.removeFile(c.id, x[1], { byClient: true })) return send(res, 404, { error: 'That file isn\'t here.' });
      store.addLog({ type: 'activity', clientId: c.id, text: 'Removed a file they had uploaded.' });
      return send(res, 200, portalView(c));
    }
    return send(res, 404, { error: 'Not found.' });
  }

  async function api(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route.startsWith('/api/portal/')) return portal(req, res, route);
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-sheepdog'] !== '1') return send(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set SHEEPDOG_PASSWORD to sign in from another computer.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('admin', version), { secure: trustProxy || req.socket.encrypted }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!isAdmin(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-sheepdog'] !== '1') return send(res, 403, { error: 'Changes must come from the dashboard.' });
    // Remember the address the firm uses, for links in reminders sent on a schedule.
    if (!env.SHEEPDOG_PUBLIC_URL && originOf(req) && !LOOPBACK(remoteOf(req)) && store.config.publicUrl !== originOf(req)) { publicUrl = originOf(req); store.config.publicUrl = publicUrl; store.saveConfig(); }
    if (!publicUrl && originOf(req)) publicUrl = originOf(req);

    if (route === '/api/state' && method === 'GET') {
      return send(res, 200, { firm: store.config.firm, reminders: store.config.reminders, timezone: store.config.timezone, retentionDays: store.config.retentionDays, today: store.today(), clients: store.clients.map(summary), setup: { passwordSet: Boolean(password), email: Boolean(mail), publicUrl: Boolean(env.SHEEPDOG_PUBLIC_URL) } });
    }
    if (route === '/api/settings' && method === 'PUT') return send(res, 200, { config: store.setSettings(await readJson(req)) });
    if (route === '/api/reminders/run' && method === 'POST') return send(res, 200, { sent: await tick() });
    if (route === '/api/clients' && method === 'POST') { const c = store.addClient(await readJson(req)); store.addLog({ type: 'activity', clientId: c.id, text: 'Added as a client.' }); return send(res, 201, { client: summary(c) }); }
    if ((m = /^\/api\/files\/([a-f0-9]{12})\/([a-f0-9]{16})$/.exec(route)) && method === 'GET') {
      const found = store.findFile(m[1], m[2]);
      if (!found || !fs.existsSync(store.filePath(m[1], m[2]))) return send(res, 404, { error: 'That file isn\'t kept any more.' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(found.file.name)}`, 'Content-Length': found.file.size, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'no-store' });
      return fs.createReadStream(store.filePath(m[1], m[2])).pipe(res);
    }
    if ((m = /^\/api\/clients\/([a-f0-9]{12})(\/.*)?$/.exec(route))) {
      const c = store.client(m[1]);
      if (!c) return send(res, 404, { error: 'That client isn\'t in Sheepdog.' });
      const sub = m[2] ?? '';
      let x;
      if (!sub && method === 'GET') return send(res, 200, { client: c, summary: summary(c), link: linkFor(c), emails: store.emailsFor(c.id).slice(0, 50), activity: store.log.filter((l) => l.clientId === c.id).slice(0, 50), preview: writeEmail('request', { firm: store.config.firm, client: c, items: c.items, link: linkFor(c), today: store.today() }) });
      if (!sub && method === 'PUT') return send(res, 200, { client: store.updateClient(c.id, await readJson(req)) });
      if (!sub && method === 'DELETE') { store.removeClient(c.id); return send(res, 200, { ok: true }); }
      if (sub === '/link' && method === 'POST') { store.newLink(c.id); store.addLog({ type: 'activity', clientId: c.id, text: 'Made a new upload link. The old one stopped working.' }); return send(res, 200, { link: linkFor(c) }); }
      if (sub === '/items' && method === 'POST') {
        const b = await readJson(req);
        const list = Array.isArray(b.items) ? b.items : [b];
        if (!list.length || list.length > 50) throw new InputError('Add between 1 and 50 requests at a time.');
        const made = list.map((i) => store.addItem(c.id, i, { save: false }));
        store.save();
        return send(res, 201, { items: made });
      }
      if ((x = /^\/items\/([a-f0-9]{10})$/.exec(sub))) {
        if (method === 'PUT') { const item = store.updateItem(c.id, x[1], await readJson(req)); return item ? send(res, 200, { item }) : send(res, 404, { error: 'That request isn\'t here.' }); }
        if (method === 'DELETE') return store.removeItem(c.id, x[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'That request isn\'t here.' });
      }
      if ((x = /^\/items\/([a-f0-9]{10})\/again$/.exec(sub)) && method === 'POST') {
        const b = await readJson(req);
        const item = store.updateItem(c.id, x[1], { status: 'open', firmNote: b.reason ?? '' });
        if (!item) return send(res, 404, { error: 'That request isn\'t here.' });
        const r = b.email === false ? null : await emailClient(c, 'again', { items: [item], reason: item.firmNote });
        return send(res, 200, { item, email: r });
      }
      if (sub === '/send' && method === 'POST') {
        if (!c.items.some((i) => i.status === 'open')) return send(res, 400, { error: 'Nothing is waiting from this client. Add a request first.' });
        return send(res, 200, { email: await emailClient(c, 'request') });
      }
      if (sub === '/files.zip' && method === 'GET') {
        const files = [];
        let total = 0;
        for (const item of c.items) for (const f of item.files) {
          const p = store.filePath(c.id, f.id);
          if (!fs.existsSync(p)) continue;
          total += f.size;
          if (total > 500 * 1048576) throw new InputError('That\'s more than 500 MB. Download the files one request at a time.');
          const folder = safeName(item.title).replace(/\.+$/, '');
          files.push({ name: `${folder}/${f.id.slice(0, 4)}-${f.name}`, data: fs.readFileSync(p) });
        }
        if (!files.length) return send(res, 404, { error: 'No files from this client yet.' });
        const name = `${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client'}-${store.today()}.zip`;
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
        return res.end(zip(files, new Date(now())));
      }
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      let file;
      const extra = {};
      if (/^\/c\/[A-Za-z0-9_-]{30,64}$/.test(url.pathname)) { file = path.join(SITE, 'portal', 'index.html'); extra['X-Robots-Tag'] = 'noindex'; } else file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => { clearInterval(timer); for (const p of pending.values()) clearTimeout(p.timer); });
  Object.assign(server, { store, password, tick, flushNotify, pending });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Sheepdog is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No SHEEPDOG_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.SHEEPDOG_EMAIL_PROVIDER) console.log('  No email service set, so Sheepdog shows each email for you to send yourself.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
