// Sheepdog's data, kept in the data folder:
//   config.json        your firm's details and reminder settings
//   clients.json       clients, their requests and the files they sent
//   log.json           emails sent and what clients did, newest first
//   files/<client>/    the uploaded files themselves, under random names
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_REMINDERS, localNow } from './reminders.js';

export class InputError extends Error {}
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const id = (n = 6) => crypto.randomBytes(n).toString('hex');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[A-Za-z]{2,}$/;

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
const validDate = (d) => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    this.filesDir = path.join(dir, 'files');
    fs.mkdirSync(this.filesDir, { recursive: true });
    this.configFile = path.join(dir, 'config.json');
    this.clientsFile = path.join(dir, 'clients.json');
    this.logFile = path.join(dir, 'log.json');
    const config = readJson(this.configFile, {});
    this.config = { firm: { name: '', replyTo: '', signature: '', notify: '' }, timezone: 'UTC', retentionDays: 0, ...config, reminders: { ...DEFAULT_REMINDERS, ...config.reminders } };
    this.clients = readJson(this.clientsFile, []);
    this.log = readJson(this.logFile, []);
  }
  iso() { return new Date(this.now()).toISOString(); }
  today() { return localNow(this.now(), this.config.timezone).day; }
  saveConfig() { writeJson(this.configFile, this.config); }
  save() { writeJson(this.clientsFile, this.clients); }
  addLog(entry) {
    this.log.unshift({ at: this.iso(), ...entry });
    this.log = this.log.slice(0, 5000);
    writeJson(this.logFile, this.log);
  }

  // ----- settings -----
  setSettings(input) {
    const f = input.firm ?? {};
    for (const k of ['name', 'signature']) if (f[k] !== undefined) this.config.firm[k] = text(f[k], k === 'signature' ? 500 : 120);
    for (const k of ['replyTo', 'notify']) if (f[k] !== undefined) {
      const v = text(f[k], 200);
      if (v && !EMAIL.test(v)) throw new InputError(`"${v}" isn't an email address.`);
      this.config.firm[k] = v;
    }
    if (input.timezone !== undefined) {
      try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }); } catch { throw new InputError(`"${input.timezone}" isn't a time zone Sheepdog knows, like America/Chicago.`); }
      this.config.timezone = text(input.timezone, 60);
    }
    if (input.retentionDays !== undefined) {
      const n = Number(input.retentionDays);
      if (!Number.isInteger(n) || n < 0 || n > 3650) throw new InputError('Keep files for between 0 (forever) and 3650 days.');
      this.config.retentionDays = n;
    }
    const r = input.reminders ?? {};
    const num = (k, min, max) => {
      if (r[k] === undefined) return;
      const n = Number(r[k]);
      if (!Number.isInteger(n) || n < min || n > max) throw new InputError(`Reminder setting ${k} should be a whole number from ${min} to ${max}.`);
      this.config.reminders[k] = n;
    };
    num('beforeDays', 0, 30); num('everyDaysOverdue', 0, 30); num('maxReminders', 0, 20); num('hour', 0, 23);
    if (r.onDue !== undefined) this.config.reminders.onDue = Boolean(r.onDue);
    this.saveConfig();
    return this.config;
  }

  // ----- clients -----
  client(cid) { return this.clients.find((c) => c.id === cid) ?? null; }
  clientByToken(token) {
    if (!token || token.length < 30) return null;
    const want = Buffer.from(token);
    return this.clients.find((c) => !c.archived && c.token.length === token.length && crypto.timingSafeEqual(Buffer.from(c.token), want)) ?? null;
  }
  checkClient(input, old = {}) {
    const c = { name: text(input.name ?? old.name, 120), contactName: text(input.contactName ?? old.contactName, 120), email: text(input.email ?? old.email, 200).toLowerCase() };
    if (!c.name) throw new InputError('Give the client a name, like "Riverside Bakery".');
    if (c.email && !EMAIL.test(c.email)) throw new InputError(`"${c.email}" isn't an email address.`);
    return c;
  }
  addClient(input) {
    if (this.clients.length >= 2000) throw new InputError('Sheepdog keeps up to 2,000 clients.');
    const c = { id: id(), ...this.checkClient(input), token: crypto.randomBytes(24).toString('base64url'), createdAt: this.iso(), archived: false, paused: false, items: [], monthly: [], monthlyDone: null };
    this.clients.push(c);
    this.save();
    return c;
  }
  updateClient(cid, input) {
    const c = this.client(cid);
    if (!c) return null;
    Object.assign(c, this.checkClient(input, c));
    if (input.paused !== undefined) c.paused = Boolean(input.paused);
    if (input.archived !== undefined) c.archived = Boolean(input.archived);
    if (input.monthly !== undefined) {
      const list = Array.isArray(input.monthly) ? input.monthly : [];
      c.monthly = list.slice(0, 20).map((m) => ({ title: text(m.title, 120), day: Math.min(28, Math.max(1, Math.round(Number(m.day) || 10))) })).filter((m) => m.title);
    }
    this.save();
    return c;
  }
  newLink(cid) {
    const c = this.client(cid);
    if (!c) return null;
    c.token = crypto.randomBytes(24).toString('base64url');
    this.save();
    return c;
  }
  removeClient(cid) {
    const before = this.clients.length;
    this.clients = this.clients.filter((c) => c.id !== cid);
    if (this.clients.length === before) return false;
    fs.rmSync(path.join(this.filesDir, cid), { recursive: true, force: true });
    this.save();
    return true;
  }

  // ----- requests -----
  item(c, iid) { return c.items.find((i) => i.id === iid) ?? null; }
  addItem(cid, input, { save = true } = {}) {
    const c = this.client(cid);
    if (!c) return null;
    const title = text(input.title, 120);
    if (!title) throw new InputError('Say what you need, like "December bank statement".');
    const dueDate = text(input.dueDate, 10) || null;
    if (dueDate && !validDate(dueDate)) throw new InputError('The due date should be a date, like 2027-01-10.');
    if (c.items.length >= 500) throw new InputError('This client has 500 requests. Remove some finished ones first.');
    const item = { id: id(5), title, note: text(input.note, 500), dueDate, createdAt: this.iso(), status: 'open', files: [], clientNote: '', firmNote: '', source: input.source ?? 'firm' };
    c.items.push(item);
    if (save) this.save();
    return item;
  }
  updateItem(cid, iid, input) {
    const c = this.client(cid);
    const item = c && this.item(c, iid);
    if (!item) return null;
    if (input.title !== undefined) { const t = text(input.title, 120); if (!t) throw new InputError('Say what you need.'); item.title = t; }
    if (input.note !== undefined) item.note = text(input.note, 500);
    if (input.dueDate !== undefined) { const d = text(input.dueDate, 10) || null; if (d && !validDate(d)) throw new InputError('The due date should be a date, like 2027-01-10.'); item.dueDate = d; }
    if (input.status !== undefined) {
      if (!['open', 'received', 'done', 'not-available'].includes(input.status)) throw new InputError('Unknown status.');
      item.status = input.status;
      if (input.status === 'open') { item.reopenedAt = this.iso(); item.createdAt = this.iso(); }
      if (input.status === 'done') item.doneAt = this.iso();
    }
    if (input.firmNote !== undefined) item.firmNote = text(input.firmNote, 500);
    this.save();
    return item;
  }
  removeItem(cid, iid) {
    const c = this.client(cid);
    const item = c && this.item(c, iid);
    if (!item) return false;
    for (const f of item.files) fs.rmSync(this.filePath(cid, f.id), { force: true });
    c.items = c.items.filter((i) => i !== item);
    this.save();
    return true;
  }

  // ----- files -----
  filePath(cid, fid) { return path.join(this.filesDir, cid, fid); }
  addFile(cid, iid, { name, type, data }) {
    const c = this.client(cid);
    const item = c && this.item(c, iid);
    if (!item) return null;
    if (item.status === 'done') throw new InputError('This one is already marked as done. Ask your bookkeeper if you need to send a new version.');
    if (item.files.length >= 50) throw new InputError('That\'s the most files one request can take. Put the rest in a zip.');
    const fid = id(8);
    fs.mkdirSync(path.join(this.filesDir, cid), { recursive: true });
    fs.writeFileSync(this.filePath(cid, fid), data, { mode: 0o600 });
    const file = { id: fid, name, type: text(type, 100), size: data.length, at: this.iso(), sha256: crypto.createHash('sha256').update(data).digest('hex') };
    item.files.push(file);
    if (item.status === 'open' || item.status === 'not-available') item.status = 'received';
    item.receivedAt = this.iso();
    this.save();
    return file;
  }
  removeFile(cid, fid, { byClient = false } = {}) {
    const c = this.client(cid);
    if (!c) return false;
    for (const item of c.items) {
      const f = item.files.find((x) => x.id === fid);
      if (!f) continue;
      if (byClient && (item.status === 'done' || this.now() - Date.parse(f.at) > 24 * 3600e3)) throw new InputError('This file can\'t be removed any more. Ask your bookkeeper if something\'s wrong with it.');
      fs.rmSync(this.filePath(cid, fid), { force: true });
      item.files = item.files.filter((x) => x !== f);
      if (!item.files.length && item.status === 'received') item.status = 'open';
      this.save();
      return true;
    }
    return false;
  }
  findFile(cid, fid) {
    const c = this.client(cid);
    for (const item of c?.items ?? []) { const f = item.files.find((x) => x.id === fid); if (f) return { client: c, item, file: f }; }
    return null;
  }

  // ----- monthly requests and clean-up -----
  /** On or after the 1st, adds each client's monthly items for last month, once per month. */
  runMonthly() {
    const today = this.today();
    const month = today.slice(0, 7);
    const last = new Date(`${month}-01T12:00:00Z`);
    last.setUTCMonth(last.getUTCMonth() - 1);
    const label = last.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const made = [];
    for (const c of this.clients) {
      if (c.archived || !c.monthly.length || c.monthlyDone === month) continue;
      for (const m of c.monthly) made.push({ client: c, item: this.addItem(c.id, { title: m.title.replace(/\{month\}/gi, label), dueDate: `${month}-${String(m.day).padStart(2, '0')}`, source: 'monthly' }, { save: false }) });
      c.monthlyDone = month;
    }
    if (made.length) this.save();
    return made;
  }
  /** Deletes files kept longer than the retention setting, once their request is done. */
  runRetention() {
    const days = this.config.retentionDays;
    if (!days) return 0;
    const cutoff = this.now() - days * 86400000;
    let n = 0;
    for (const c of this.clients) for (const item of c.items) {
      if (item.status !== 'done' || !item.doneAt || Date.parse(item.doneAt) > cutoff || !item.files.length) continue;
      for (const f of item.files) { fs.rmSync(this.filePath(c.id, f.id), { force: true }); n++; }
      item.files = [];
      item.filesDeletedAt = this.iso();
    }
    if (n) this.save();
    return n;
  }
  emailsFor(cid) { return this.log.filter((l) => l.clientId === cid && l.type === 'email'); }
}
