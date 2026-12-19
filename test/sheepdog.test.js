import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { start, fakeMail, MAIL_ENV, NOW, PDF } from './helpers.js';
import { reminderDue, writeEmail, DEFAULT_REMINDERS, daysBetween, addDays } from '../src/reminders.js';
import { safeName, checkUpload, looksDangerous } from '../src/files.js';
import { staticFile } from '../server.mjs';

const DAY = 86400000;
const item = (o) => ({ id: 'aaaaaaaaaa', title: 'December bank statement', status: 'open', createdAt: '2027-01-01T09:00:00Z', dueDate: '2027-01-10', files: [], ...o });
const client = { name: 'Riverside Bakery', contactName: 'Maria Lopez', email: 'maria@bakery.test' };

test('reminder rules', () => {
  const s = DEFAULT_REMINDERS;
  const due = (today, items = [item()], sent = [], c = client) => reminderDue({ client: c, items, sent, settings: s, today });
  assert.equal(daysBetween('2027-01-07', '2027-01-10'), 3);
  assert.equal(addDays('2027-01-31', 1), '2027-02-01');
  assert.equal(due('2027-01-06'), null);
  assert.equal(due('2027-01-07'), 'before');
  assert.equal(due('2027-01-10'), 'due');
  assert.equal(due('2027-01-11'), null);
  assert.equal(due('2027-01-13'), 'overdue');
  assert.equal(due('2027-01-16'), 'overdue');
  // Nothing once it's all in, while paused, or without an email address.
  assert.equal(due('2027-01-10', [item({ status: 'received' })]), null);
  assert.equal(due('2027-01-10', [item({ status: 'not-available' })]), null);
  assert.equal(due('2027-01-10', [item()], [], { ...client, paused: true }), null);
  assert.equal(due('2027-01-10', [item()], [], { ...client, email: '' }), null);
  // One email a day, and no more than the limit.
  assert.equal(due('2027-01-10', [item()], [{ at: '2027-01-10T09:00:00Z', kind: 'request', ok: true }]), null);
  const five = Array.from({ length: 5 }, (_, i) => ({ at: `2027-01-0${i + 2}T09:00:00Z`, kind: 'before', ok: true }));
  assert.equal(due('2027-01-13', [item()], five), null);
  // Older reminders, from before this request, don't count toward the limit.
  assert.equal(due('2027-01-13', [item({ createdAt: '2027-01-09T00:00:00Z' })], five), 'overdue');
  // Undated requests get the first email but no reminders.
  assert.equal(due('2027-01-10', [item({ dueDate: null })]), null);
});

test('emails are short, polite and list what is still needed', () => {
  const firm = { name: 'Northside Books', signature: 'Dana at Northside Books' };
  const items = [item(), item({ id: 'b', title: 'Credit card statement', dueDate: '2027-01-12' }), item({ id: 'c', title: 'Payroll report', status: 'received' })];
  const e = writeEmail('request', { firm, client, items, link: 'https://docs.firm.test/c/TOKEN', today: '2027-01-04' });
  assert.equal(e.subject, 'Documents we need from you, Maria');
  assert.match(e.text, /^Hi Maria,/);
  assert.match(e.text, /- December bank statement \(due Sun 10 Jan\)\n- Credit card statement \(due Tue 12 Jan\)/);
  assert.ok(!e.text.includes('Payroll report'), 'only what is still waiting');
  assert.match(e.text, /https:\/\/docs\.firm\.test\/c\/TOKEN/);
  assert.match(e.text, /Dana at Northside Books\n$/);
  const o = writeEmail('overdue', { firm, client, items: [item()], link: 'x', today: '2027-01-13' });
  assert.equal(o.subject, 'Still needed: December bank statement');
  assert.match(o.text, /\(was due Sun 10 Jan\)/);
  const a = writeEmail('again', { firm, client, items: [item()], link: 'x', today: '2027-01-13', reason: 'the last page is missing' });
  assert.match(a.text, /We need this one again: the last page is missing/);
});

test('uploads are checked', () => {
  assert.equal(safeName('../../etc/passwd'), '.._.._etc_passwd'.replace(/^\.+/, ''));
  assert.equal(safeName('Statement <Dec>.pdf'), 'Statement Dec.pdf');
  assert.equal(safeName(''), 'file');
  assert.ok(safeName(`${'a'.repeat(300)}.pdf`).endsWith('.pdf'));
  assert.ok(safeName(`${'a'.repeat(300)}.pdf`).length <= 120);
  assert.throws(() => checkUpload('run.exe', 10), /can't be uploaded/);
  assert.throws(() => checkUpload('page.html', 10), /can't be uploaded/);
  assert.throws(() => checkUpload('big.pdf', 30 * 1048576), /up to 25 MB/);
  assert.doesNotThrow(() => checkUpload('Bank Export.QBO', 10));
  assert.ok(looksDangerous(Buffer.from('<!DOCTYPE html><script>alert(1)</script>')));
  assert.ok(looksDangerous(Buffer.from('  <svg onload=alert(1)>')));
  assert.ok(!looksDangerous(PDF));
});

test('the whole round: request, email, upload, accept, ask again', async () => {
  const mail = fakeMail();
  const s = await start({ ...MAIL_ENV }, { fetch: mail });
  try {
    await s.json('/api/settings', { method: 'PUT', body: { firm: { name: 'Northside Books', replyTo: 'dana@northside.test', signature: 'Dana', notify: 'dana@northside.test' } } });
    assert.equal((await s.call('/api/clients', { method: 'POST', body: { name: '', email: 'x' } })).status, 400);
    assert.equal((await s.call('/api/clients', { method: 'POST', body: { name: 'Riverside', email: 'not an email' } })).status, 400);
    const { client: c } = await s.json('/api/clients', { method: 'POST', body: { name: 'Riverside Bakery', contactName: 'Maria Lopez', email: 'Maria@Bakery.test' } });
    assert.equal(c.email, 'maria@bakery.test');
    assert.equal((await s.call(`/api/clients/${c.id}/send`, { method: 'POST' })).status, 400, 'nothing to ask for yet');
    assert.equal((await s.call(`/api/clients/${c.id}/items`, { method: 'POST', body: { title: 'x', dueDate: '2027-02-30' } })).status, 400, 'impossible date');
    const { items } = await s.json(`/api/clients/${c.id}/items`, { method: 'POST', body: { items: [{ title: 'December bank statement', dueDate: '2027-01-10' }, { title: 'Credit card statement', dueDate: '2027-01-10', note: 'The Amex one, please.' }] } });
    assert.equal(items.length, 2);

    let detail = await s.json(`/api/clients/${c.id}`);
    const token = detail.client.token;
    assert.equal(detail.link, `https://docs.firm.test/c/${token}`);
    assert.match(detail.preview.text, /December bank statement/);

    const sent = await s.json(`/api/clients/${c.id}/send`, { method: 'POST' });
    assert.equal(sent.email.ok, true);
    assert.equal(mail.sent.length, 1);
    assert.equal(mail.sent[0].to, 'maria@bakery.test');
    assert.equal(mail.sent[0].replyTo, 'dana@northside.test');
    assert.equal(mail.sent[0].auth, 'Bearer re_test');

    // The client's page.
    const page = await fetch(`${s.base}/c/${token}`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex');
    let portal = await (await fetch(`${s.base}/api/portal/${token}`)).json();
    assert.equal(portal.firm.name, 'Northside Books');
    assert.equal(portal.items.length, 2);
    assert.equal(portal.items[1].note, 'The Amex one, please.');
    assert.equal(JSON.stringify(portal).includes('maria@bakery.test'), false, 'the page shows no email addresses');

    // Upload: wrong type, disguised HTML, and a real PDF.
    let r = await s.upload(token, items[0].id, 'virus.exe', Buffer.from('MZ...'));
    assert.equal(r.status, 400);
    r = await s.upload(token, items[0].id, 'statement.pdf', Buffer.from('<html><script>alert(1)</script></html>'));
    assert.equal(r.status, 400);
    r = await s.upload(token, items[0].id, 'Dec statement (final).pdf', PDF);
    assert.equal(r.status, 201);
    portal = await r.json();
    assert.equal(portal.items[0].status, 'received');
    assert.equal(portal.items[0].files[0].name, 'Dec statement (final).pdf');
    assert.equal(portal.items[0].files[0].removable, true);
    assert.equal((await fetch(`${s.base}/api/portal/${token}/items/${items[1].id}/files`, { method: 'PUT', headers: { 'X-Filename': 'a.pdf' }, body: PDF })).status, 403, 'needs the page\'s header');

    // "I don't have this."
    assert.equal((await fetch(`${s.base}/api/portal/${token}/items/${items[1].id}/missing`, { method: 'POST', headers: { 'X-Sheepdog': '1', 'Content-Type': 'application/json' }, body: '{"note":""}' })).status, 400);
    portal = await (await fetch(`${s.base}/api/portal/${token}/items/${items[1].id}/missing`, { method: 'POST', headers: { 'X-Sheepdog': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'We closed that card in November.' }) })).json();
    assert.equal(portal.items[1].status, 'not-available');

    // The firm hears about the upload, once.
    await s.server.flushNotify(c.id);
    assert.equal(mail.sent.length, 2);
    assert.equal(mail.sent[1].to, 'dana@northside.test');
    assert.match(mail.sent[1].subject, /Riverside Bakery sent 1 file/);

    // The firm downloads it.
    detail = await s.json(`/api/clients/${c.id}`);
    const file = detail.client.items[0].files[0];
    const dl = await s.call(`/api/files/${c.id}/${file.id}`);
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
    assert.match(dl.headers.get('content-disposition'), /attachment; filename\*=UTF-8''Dec%20statement%20\(final\)\.pdf/);
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()), PDF);
    assert.equal((await fetch(`${s.base}/api/files/${c.id}/${file.id}`)).status, 200, 'loopback without a password is the firm');
    const zipRes = await s.call(`/api/clients/${c.id}/files.zip`);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    assert.ok((await zipRes.arrayBuffer()).byteLength > PDF.length);

    // Ask again with a reason: back to open, and the client is told why.
    const again = await s.json(`/api/clients/${c.id}/items/${items[0].id}/again`, { method: 'POST', body: { reason: 'the last page is missing' } });
    assert.equal(again.item.status, 'open');
    assert.match(mail.sent.at(-1).text, /We need this one again: the last page is missing/);
    portal = await (await fetch(`${s.base}/api/portal/${token}`)).json();
    assert.equal(portal.items[0].firmNote, 'the last page is missing');

    // Accept it: the client can no longer remove or add files to it.
    await s.json(`/api/clients/${c.id}/items/${items[0].id}`, { method: 'PUT', body: { status: 'done' } });
    r = await s.upload(token, items[0].id, 'again.pdf', PDF);
    assert.equal(r.status, 400);
    r = await fetch(`${s.base}/api/portal/${token}/files/${file.id}`, { method: 'DELETE', headers: { 'X-Sheepdog': '1' } });
    assert.equal(r.status, 400);

    // A new link stops the old one.
    const { link } = await s.json(`/api/clients/${c.id}/link`, { method: 'POST' });
    assert.notEqual(link, detail.link);
    assert.equal((await fetch(`${s.base}/api/portal/${token}`)).status, 404);

    // Removing the client removes the files.
    await s.json(`/api/clients/${c.id}`, { method: 'DELETE' });
    assert.equal(fs.existsSync(`${s.dataDir}/files/${c.id}`), false);
  } finally { await s.close(); }
});

test('reminders on schedule, monthly requests and clean-up', async () => {
  const mail = fakeMail();
  const clock = { t: Date.parse('2027-01-07T08:00:00Z') };
  const s = await start({ ...MAIL_ENV }, { fetch: mail, clock });
  try {
    await s.json('/api/settings', { method: 'PUT', body: { firm: { name: 'Northside Books' }, reminders: { hour: 9 }, retentionDays: 30 } });
    const { client: c } = await s.json('/api/clients', { method: 'POST', body: { name: 'Riverside Bakery', contactName: 'Maria', email: 'maria@bakery.test' } });
    s.server.store.client(c.id).items.push({ id: 'aaaaaaaaaa', title: 'December bank statement', note: '', dueDate: '2027-01-10', createdAt: '2027-01-01T09:00:00Z', status: 'open', files: [], clientNote: '', firmNote: '', source: 'firm' });
    // Before 9am: nothing yet.
    assert.deepEqual(await s.server.tick(), []);
    clock.t = Date.parse('2027-01-07T10:00:00Z');
    let sent = await s.server.tick();
    assert.deepEqual(sent, [{ client: 'Riverside Bakery', kind: 'before', ok: true }]);
    assert.equal(mail.sent[0].subject, 'A reminder: December bank statement due Sun 10 Jan');
    assert.deepEqual(await s.server.tick(), [], 'once a day');
    clock.t = Date.parse('2027-01-10T10:00:00Z');
    assert.equal((await s.server.tick())[0].kind, 'due');
    clock.t = Date.parse('2027-01-13T10:00:00Z');
    assert.equal((await s.server.tick())[0].kind, 'overdue');

    // Monthly requests appear on the 1st, once.
    await s.json(`/api/clients/${c.id}`, { method: 'PUT', body: { monthly: [{ title: 'Bank statement for {month}', day: 10 }, { title: 'Receipts for {month}', day: 15 }] } });
    clock.t = Date.parse('2027-02-01T10:00:00Z');
    await s.server.tick();
    await s.server.tick();
    const items = s.server.store.client(c.id).items.filter((i) => i.source === 'monthly');
    assert.deepEqual(items.map((i) => [i.title, i.dueDate]), [['Bank statement for January 2027', '2027-02-10'], ['Receipts for January 2027', '2027-02-15']]);

    // Files are deleted 30 days after their request is done.
    const it = items[0];
    s.server.store.addFile(c.id, it.id, { name: 'jan.pdf', type: 'application/pdf', data: PDF });
    s.server.store.updateItem(c.id, it.id, { status: 'done' });
    const fid = s.server.store.client(c.id).items.find((i) => i.id === it.id).files[0].id;
    assert.ok(fs.existsSync(s.server.store.filePath(c.id, fid)));
    clock.t += 31 * DAY;
    await s.server.tick();
    assert.equal(fs.existsSync(s.server.store.filePath(c.id, fid)), false);
    assert.ok(s.server.store.client(c.id).items.find((i) => i.id === it.id).filesDeletedAt);

    // Pausing stops reminders.
    await s.json(`/api/clients/${c.id}`, { method: 'PUT', body: { paused: true } });
    const before = mail.sent.length;
    clock.t = Date.parse('2027-03-10T10:00:00Z');
    await s.server.tick();
    assert.equal(mail.sent.length, before);
  } finally { await s.close(); }
});

test('without an email service, Sheepdog hands you the email to send', async () => {
  const s = await start({});
  try {
    const { client: c } = await s.json('/api/clients', { method: 'POST', body: { name: 'Riverside Bakery', email: 'maria@bakery.test' } });
    await s.json(`/api/clients/${c.id}/items`, { method: 'POST', body: { title: 'December bank statement' } });
    const r = await s.json(`/api/clients/${c.id}/send`, { method: 'POST' });
    assert.equal(r.email.ok, false);
    assert.match(r.email.error, /copy this email/);
    assert.match(r.email.text, /December bank statement/);
    assert.equal(r.email.to, 'maria@bakery.test');
  } finally { await s.close(); }
});

test('links, password and files are protected', async () => {
  const s = await start({ SHEEPDOG_PASSWORD: 'good dog' });
  try {
    assert.equal((await s.call('/api/state')).status, 401);
    await s.call('/api/login', { method: 'POST', body: { password: 'good dog' } });
    const { client: c } = await s.json('/api/clients', { method: 'POST', body: { name: 'Riverside Bakery' } });
    const { items } = await s.json(`/api/clients/${c.id}/items`, { method: 'POST', body: { title: 'Statement' } });
    const token = (await s.json(`/api/clients/${c.id}`)).client.token;
    await s.upload(token, items[0].id, 'a.pdf', PDF);
    const fid = (await s.json(`/api/clients/${c.id}`)).client.items[0].files[0].id;
    s.signOut();
    assert.equal((await s.call(`/api/files/${c.id}/${fid}`)).status, 401, 'files need the firm\'s sign-in');
    assert.equal((await s.call(`/api/clients/${c.id}/files.zip`)).status, 401);
    assert.equal((await fetch(`${s.base}/api/portal/${'x'.repeat(32)}`)).status, 404);
    assert.equal((await fetch(`${s.base}/c/${'x'.repeat(32)}`)).status, 200, 'the page loads, then says the link is wrong');
    assert.equal(staticFile('/app/../server.mjs'), null);
    assert.equal(staticFile('/data/clients.json'), null);
    assert.equal(staticFile('/portal/../../data/clients.json'), null);
  } finally { await s.close(); }
});
