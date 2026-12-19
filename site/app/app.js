// The firm's dashboard. On the project's website (or with #demo) it runs as a demo
// with made-up clients, and nothing is emailed or saved.
(() => {
  const $ = (id) => document.getElementById(id);
  const ROOT = new URL('../', location.href);
  const DEMO = location.hash === '#demo' || location.hostname.endsWith('github.io');
  const COMMON = ['Bank statement for {month}', 'Credit card statement for {month}', 'Receipts for {month}', 'Payroll report for {month}', 'Sales tax report', 'Loan statement', 'Invoices you sent in {month}', 'Bills you paid in {month}', 'W-9 forms for new contractors', '1099 details for contractors'];
  let state = null;
  let current = null;
  let editing = false;

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  let toastTimer;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }
  const nice = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '–');
  const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
  const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const field = (f, n) => f.elements.namedItem(n);

  async function api(path, { method = 'GET', body } = {}) {
    if (DEMO) return demoApi(path, method, body);
    const res = await fetch(new URL(`api${path}`, ROOT), { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Sheepdog': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || `Something went wrong (${res.status}).`); e.status = res.status; e.data = data; throw e; }
    return data;
  }
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Select the text and copy it.'); } }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').hidden = true;
    try { await api('/login', { method: 'POST', body: { password: $('login-password').value } }); $('login-password').value = ''; await load(); } catch (err) { $('login-error').textContent = err.message; $('login-error').hidden = false; }
  });
  $('logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); location.reload(); });

  function show(v) { for (const s of ['home', 'client', 'settings']) $(s).hidden = s !== v; }
  async function load() {
    try { state = await api('/state'); } catch (e) {
      if (e.status === 401) {
        $('dash').hidden = true; $('login').hidden = false;
        if (e.data?.passwordSet === false) $('login-lead').textContent = 'This dashboard only opens on the computer running Sheepdog until SHEEPDOG_PASSWORD is set.';
        return;
      }
      return toast(e.message);
    }
    $('login').hidden = true; $('dash').hidden = false;
    $('demo-note').hidden = !DEMO;
    $('logout').hidden = DEMO || !state.setup.passwordSet;
    $('email-warning').hidden = state.setup.email;
    renderHome();
    if (current) await openClient(current.client.id); else show('home');
  }
  for (const id of ['home-link', 'back', 'settings-back']) $(id).addEventListener('click', (e) => { e.preventDefault(); current = null; $('email-out').hidden = true; load(); });

  // ---------- clients ----------
  function renderHome() {
    const list = state.clients.filter((c) => $('show-archived').checked || !c.archived);
    const open = state.clients.filter((c) => !c.archived);
    const waiting = open.reduce((a, c) => a + c.open, 0);
    const late = open.reduce((a, c) => a + c.overdue, 0);
    const review = open.reduce((a, c) => a + c.received, 0);
    $('home-lead').textContent = open.length ? `Waiting for ${waiting} document${waiting === 1 ? '' : 's'}${late ? `, ${late} overdue` : ''}. ${review} received to review.` : 'Add your first client, then list what you need from them.';
    $('clients').replaceChildren(...list.map((c) => el('tr', { tabindex: '0', onclick: () => openClient(c.id), onkeydown: (e) => { if (e.key === 'Enter') openClient(c.id); } },
      el('td', {}, el('b', { text: c.name }), el('span', { class: 'sub', text: [c.contactName, c.archived ? 'Archived' : c.paused ? 'Reminders paused' : ''].filter(Boolean).join(' · ') })),
      el('td', {}, c.open ? el('span', { class: `badge ${c.overdue ? 'late' : 'wait'}`, text: `${c.open}${c.overdue ? `, ${c.overdue} late` : ''}` }) : el('span', { class: 'badge got', text: 'Nothing' })),
      el('td', { text: c.received || '–' }),
      el('td', { text: nice(c.nextDue) }),
      el('td', { text: when(c.lastUploadAt) }))));
    if (!list.length) $('clients').append(el('tr', {}, el('td', { colspan: '5', class: 'mute', text: 'No clients yet.' })));
  }
  $('show-archived').addEventListener('change', renderHome);
  function clientForm(c) {
    editing = Boolean(c);
    const f = $('client-form');
    f.reset();
    $('cf-title').textContent = c ? `Edit ${c.name}` : 'Add a client';
    $('cf-error').hidden = true;
    field(f, 'name').value = c?.name ?? '';
    field(f, 'contactName').value = c?.contactName ?? '';
    field(f, 'email').value = c?.email ?? '';
    show('home');
    f.hidden = false;
    field(f, 'name').focus();
  }
  $('add-client').addEventListener('click', () => clientForm());
  $('cf-cancel').addEventListener('click', () => { $('client-form').hidden = true; if (editing && current) openClient(current.client.id); });
  $('client-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { name: field(f, 'name').value, contactName: field(f, 'contactName').value, email: field(f, 'email').value };
    try {
      const out = editing ? await api(`/clients/${current.client.id}`, { method: 'PUT', body }) : await api('/clients', { method: 'POST', body });
      f.hidden = true;
      current = { client: { id: out.client.id } };
      await load();
    } catch (err) { $('cf-error').textContent = err.message; $('cf-error').hidden = false; }
  });

  // ---------- one client ----------
  const STATUS = { open: ['Waiting', 'wait'], received: ['Received', 'got'], done: ['Done', ''], 'not-available': ['They don\'t have it', ''] };
  function itemRow(i) {
    const c = current.client;
    const late = i.status === 'open' && i.dueDate && i.dueDate < state.today;
    const act = async (path, body, method = 'PUT') => { try { await api(`/clients/${c.id}/items/${i.id}${path}`, { method, body }); await openClient(c.id); } catch (e) { toast(e.message); } };
    return el('div', { class: 'item' },
      el('div', { class: 'head' },
        el('div', {}, el('b', { text: i.title }), el('span', { class: 'mute', text: `  ${i.dueDate ? `due ${nice(i.dueDate)}` : 'no due date'}${i.source === 'monthly' ? ' · monthly' : i.source === 'client' ? ' · added by the client' : ''}` })),
        el('span', { class: `badge ${late ? 'late' : STATUS[i.status][1]}`, text: late ? 'Overdue' : STATUS[i.status][0] })),
      i.note ? el('span', { class: 'mute', text: i.note }) : null,
      i.clientNote ? el('div', { class: 'client-note' }, el('b', { text: 'They said: ' }), i.clientNote) : null,
      i.files.length ? el('ul', { class: 'files' }, ...i.files.map((f) => el('li', {}, el('a', { href: DEMO ? '#' : new URL(`api/files/${c.id}/${f.id}`, ROOT).href, download: f.name, onclick: (e) => { if (DEMO) { e.preventDefault(); toast('The demo has no real files.'); } }, text: `${f.name} · ${size(f.size)}` })))) : null,
      i.filesDeletedAt ? el('span', { class: 'mute', text: `Files deleted ${when(i.filesDeletedAt)}, as your settings ask.` }) : null,
      el('div', { class: 'actions' },
        i.status === 'received' || i.status === 'not-available' ? el('button', { class: 'btn small primary', type: 'button', onclick: () => act('', { status: 'done' }), text: 'Mark done' }) : null,
        i.status !== 'open' ? el('button', { class: 'btn small', type: 'button', onclick: async () => {
          const reason = prompt('What do you need instead? The client sees this, and gets an email.', i.firmNote || '');
          if (reason === null) return;
          try { const r = await api(`/clients/${c.id}/items/${i.id}/again`, { method: 'POST', body: { reason } }); showEmail(r.email); await openClient(c.id); } catch (e) { toast(e.message); }
        }, text: 'Ask again' }) : null,
        el('button', { class: 'btn small danger', type: 'button', onclick: () => { if (confirm(`Remove "${i.title}"${i.files.length ? ' and its files' : ''}?`)) act('', null, 'DELETE'); }, text: 'Remove' })));
  }
  function showEmail(r) {
    if (!r) return;
    if (r.ok) { $('email-out').hidden = true; toast(`Emailed ${r.to}.`); return; }
    $('email-out').hidden = false;
    $('eo-to').textContent = `${r.error}${r.to ? ` To: ${r.to}` : ''}`;
    $('eo-subject').textContent = r.subject;
    $('eo-text').textContent = r.text;
  }
  $('copy-email').addEventListener('click', () => copy(`${$('eo-subject').textContent}\n\n${$('eo-text').textContent}`));
  function monthlyRow(m = { title: '', day: 10 }) {
    return el('div', { class: 'monthly-row' }, el('label', {}, el('span', { class: 'hint', text: 'What' }), el('input', { name: 'title', value: m.title, list: 'common', placeholder: 'Bank statement for {month}' })), el('label', {}, el('span', { class: 'hint', text: 'Due day' }), el('input', { name: 'day', type: 'number', min: '1', max: '28', value: m.day })), el('button', { class: 'btn small danger', type: 'button', onclick: (e) => e.target.closest('.monthly-row').remove(), text: 'Remove' }));
  }
  async function openClient(id) {
    try { current = await api(`/clients/${id}`); } catch (e) { current = null; return toast(e.message); }
    const c = current.client;
    $('client-form').hidden = true;
    $('c-name').textContent = c.name;
    $('c-contact').textContent = [c.contactName, c.email].filter(Boolean).join(' · ') || 'No contact details yet.';
    $('c-link').textContent = current.link;
    $('send').textContent = state.setup.email ? 'Email the request' : 'Show the request email';
    const s = current.summary;
    $('c-counts').textContent = `${s.open} waiting · ${s.received} to review · ${s.done} done`;
    const order = { received: 0, 'not-available': 1, open: 2, done: 3 };
    $('items').replaceChildren(...[...c.items].sort((a, b) => order[a.status] - order[b.status] || String(a.dueDate ?? '9').localeCompare(String(b.dueDate ?? '9'))).map(itemRow));
    if (!c.items.length) $('items').append(el('p', { class: 'mute', text: 'Nothing requested yet. Add what you need below.' }));
    $('common').replaceChildren(...COMMON.map((v) => el('option', { value: v })));
    $('monthly').replaceChildren(...(c.monthly.length ? c.monthly : []).map(monthlyRow));
    $('paused').checked = c.paused;
    $('archive').textContent = c.archived ? 'Bring back' : 'Archive';
    $('zip').href = DEMO ? '#' : new URL(`api/clients/${c.id}/files.zip`, ROOT).href;
    $('log').replaceChildren(...current.activity.map((l) => el('li', {}, el('span', { class: 'mute', text: `${when(l.at)} · ` }), l.type === 'email' ? `${l.ok ? 'Emailed' : 'Couldn\'t email'} ${l.to}: ${l.subject}${l.error ? ` (${l.error})` : ''}` : l.text)));
    if (!current.activity.length) $('log').append(el('li', { class: 'mute', text: 'Nothing yet.' }));
    show('client');
  }
  $('send').addEventListener('click', async () => { try { const r = await api(`/clients/${current.client.id}/send`, { method: 'POST' }); showEmail(r.email); await openClient(current.client.id); } catch (e) { toast(e.message); } });
  $('edit-client').addEventListener('click', () => clientForm(current.client));
  $('copy-link').addEventListener('click', () => copy(current.link));
  $('new-link').addEventListener('click', async () => {
    if (!confirm('Make a new link? The old one stops working, so send the new one to the client.')) return;
    try { await api(`/clients/${current.client.id}/link`, { method: 'POST' }); await openClient(current.client.id); toast('New link made.'); } catch (e) { toast(e.message); }
  });
  $('item-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('if-error').hidden = true;
    const f = e.target;
    const month = new Date(); month.setDate(0);
    const title = field(f, 'title').value.replace(/\{month\}/gi, month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    try { await api(`/clients/${current.client.id}/items`, { method: 'POST', body: { title, dueDate: field(f, 'dueDate').value, note: field(f, 'note').value } }); f.reset(); await openClient(current.client.id); } catch (err) { $('if-error').textContent = err.message; $('if-error').hidden = false; }
  });
  $('add-monthly').addEventListener('click', () => $('monthly').append(monthlyRow()));
  $('save-monthly').addEventListener('click', async () => {
    const monthly = [...$('monthly').querySelectorAll('.monthly-row')].map((r) => ({ title: r.querySelector('[name=title]').value, day: r.querySelector('[name=day]').value }));
    try { await api(`/clients/${current.client.id}`, { method: 'PUT', body: { monthly } }); toast('Saved. These will be asked for on the 1st.'); await openClient(current.client.id); } catch (e) { toast(e.message); }
  });
  $('paused').addEventListener('change', async (e) => { try { await api(`/clients/${current.client.id}`, { method: 'PUT', body: { paused: e.target.checked } }); toast(e.target.checked ? 'Reminders paused.' : 'Reminders back on.'); } catch (err) { toast(err.message); } });
  $('archive').addEventListener('click', async () => { try { await api(`/clients/${current.client.id}`, { method: 'PUT', body: { archived: !current.client.archived } }); toast(current.client.archived ? 'Brought back.' : 'Archived. Their link stops working until you bring them back.'); await load(); } catch (e) { toast(e.message); } });
  $('delete-client').addEventListener('click', async () => {
    if (!confirm(`Delete ${current.client.name} and every file they sent? This can't be undone.`)) return;
    try { await api(`/clients/${current.client.id}`, { method: 'DELETE' }); current = null; await load(); } catch (e) { toast(e.message); }
  });
  $('zip').addEventListener('click', (e) => { if (DEMO) { e.preventDefault(); toast('The demo has no real files.'); } });

  // ---------- settings ----------
  $('settings-btn').addEventListener('click', () => {
    const f = $('settings-form');
    for (const k of ['name', 'signature', 'replyTo', 'notify']) field(f, k).value = state.firm[k] ?? '';
    for (const k of ['beforeDays', 'everyDaysOverdue', 'maxReminders', 'hour']) field(f, k).value = state.reminders[k];
    field(f, 'onDue').checked = state.reminders.onDue;
    field(f, 'timezone').value = state.timezone;
    field(f, 'retentionDays').value = state.retentionDays;
    $('sf-error').hidden = true;
    show('settings');
  });
  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { firm: Object.fromEntries(['name', 'signature', 'replyTo', 'notify'].map((k) => [k, field(f, k).value])), reminders: { ...Object.fromEntries(['beforeDays', 'everyDaysOverdue', 'maxReminders', 'hour'].map((k) => [k, Number(field(f, k).value)])), onDue: field(f, 'onDue').checked }, timezone: field(f, 'timezone').value, retentionDays: Number(field(f, 'retentionDays').value) };
    try { await api('/settings', { method: 'PUT', body }); toast('Saved.'); current = null; await load(); } catch (err) { $('sf-error').textContent = err.message; $('sf-error').hidden = false; }
  });

  // ---------- the demo ----------
  let demo = null;
  function demoApi(path, method, body) {
    const today = new Date().toISOString().slice(0, 10);
    const plus = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const it = (title, due, status, files = [], extra = {}) => ({ id: Math.random().toString(16).slice(2, 12), title, note: '', dueDate: due, status, files, clientNote: '', firmNote: '', source: 'firm', createdAt: ago(200), ...extra });
    demo ??= { firm: { name: 'Northside Books', signature: 'Dana at Northside Books', replyTo: 'dana@northside.example', notify: '' }, reminders: { beforeDays: 3, onDue: true, everyDaysOverdue: 3, maxReminders: 5, hour: 9 }, timezone: 'America/Chicago', retentionDays: 0, clients: [
      { id: 'c1', name: 'Riverside Bakery', contactName: 'Maria Lopez', email: 'maria@riverside.example', paused: false, archived: false, monthly: [{ title: 'Bank statement for {month}', day: 10 }], items: [it('December bank statement', plus(3), 'open', [], { source: 'monthly' }), it('Credit card statement', plus(-2), 'open'), it('Payroll report for December', plus(3), 'received', [{ id: 'f1', name: 'Payroll Dec.pdf', size: 184320, at: ago(2) }])], log: [{ at: ago(30), type: 'email', ok: true, to: 'maria@riverside.example', subject: 'Documents we need from you, Maria' }, { at: ago(2), type: 'activity', text: 'Uploaded Payroll Dec.pdf for "Payroll report for December".' }] },
      { id: 'c2', name: 'Oak & Iron Fitness', contactName: 'Jamal Reed', email: 'jamal@oakiron.example', paused: false, archived: false, monthly: [], items: [it('Receipts for December', plus(-6), 'open'), it('Loan statement', plus(5), 'not-available', [], { clientNote: 'The loan was paid off in October.' })], log: [] },
      { id: 'c3', name: 'Harbor Dental', contactName: 'Dr. Lin Chen', email: 'office@harbor.example', paused: false, archived: false, monthly: [], items: [it('December bank statement', plus(-1), 'done', [{ id: 'f2', name: 'Chase Dec 2026.pdf', size: 402100, at: ago(50) }])], log: [] },
    ] };
    const sum = (c) => { const open = c.items.filter((i) => i.status === 'open'); return { id: c.id, name: c.name, contactName: c.contactName, email: c.email, paused: c.paused, archived: c.archived, open: open.length, overdue: open.filter((i) => i.dueDate && i.dueDate < today).length, received: c.items.filter((i) => i.status === 'received').length, done: c.items.filter((i) => i.status === 'done').length, nextDue: open.map((i) => i.dueDate).filter(Boolean).sort()[0] ?? null, lastUploadAt: c.items.flatMap((i) => i.files.map((f) => f.at)).sort().at(-1) ?? null }; };
    const email = (c, subject, text) => ({ ok: false, error: 'This is a demo, so nothing is sent. On your own Sheepdog with an email service, this goes straight to the client.', to: c.email, subject, text });
    let m;
    if (path === '/state') return { firm: demo.firm, reminders: demo.reminders, timezone: demo.timezone, retentionDays: demo.retentionDays, today, clients: demo.clients.map(sum), setup: { passwordSet: true, email: true } };
    if (path === '/settings') { Object.assign(demo.firm, body.firm); Object.assign(demo.reminders, body.reminders); demo.timezone = body.timezone; demo.retentionDays = body.retentionDays; return { config: demo }; }
    if (path === '/clients' && method === 'POST') { if (!String(body.name).trim()) throw new Error('Give the client a name, like "Riverside Bakery".'); const c = { id: `c${Date.now()}`, ...body, paused: false, archived: false, monthly: [], items: [], log: [] }; demo.clients.push(c); return { client: sum(c) }; }
    if ((m = /^\/clients\/(\w+)(\/.*)?$/.exec(path))) {
      const c = demo.clients.find((x) => x.id === m[1]);
      const sub = m[2] ?? '';
      let x;
      const link = `https://docs.northside.example/c/demo-link-${c.id}`;
      if (!sub && method === 'GET') return { client: c, summary: sum(c), link, activity: c.log, emails: [] };
      if (!sub && method === 'PUT') { Object.assign(c, body); return { client: c }; }
      if (!sub && method === 'DELETE') { demo.clients = demo.clients.filter((y) => y !== c); return { ok: true }; }
      if (sub === '/items') { if (!String(body.title).trim()) throw new Error('Say what you need, like "December bank statement".'); c.items.push(it(body.title, body.dueDate || null, 'open', [], { note: body.note })); return { items: [] }; }
      if (sub === '/link') return { link };
      if (sub === '/send') { const open = c.items.filter((i) => i.status === 'open'); if (!open.length) throw new Error('Nothing is waiting from this client. Add a request first.'); return { email: email(c, `Documents we need from you, ${c.contactName.split(' ')[0]}`, `Hi ${c.contactName.split(' ')[0]},\n\nTo keep your books up to date, we need a few documents from you:\n\n${open.map((i) => `- ${i.title}`).join('\n')}\n\nYou can upload them here, from your phone or computer, with no account needed:\n${link}\n\nIf you don't have one of these, you can tell us on the same page.\n\nThanks,\n${demo.firm.signature}\n`) }; }
      if ((x = /^\/items\/(\w+)(\/again)?$/.exec(sub))) {
        const i = c.items.find((y) => y.id === x[1]);
        if (method === 'DELETE') { c.items = c.items.filter((y) => y !== i); return { ok: true }; }
        if (x[2]) { Object.assign(i, { status: 'open', firmNote: body.reason }); return { item: i, email: email(c, `We need another look at ${i.title}`, `Hi ${c.contactName.split(' ')[0]},\n\nWe need this one again${body.reason ? `: ${body.reason}` : '.'}\n\n- ${i.title}\n\n${link}\n`) }; }
        Object.assign(i, body);
        return { item: i };
      }
    }
    throw new Error('The demo can\'t do that.');
  }

  load();
})();
