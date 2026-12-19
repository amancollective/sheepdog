// A client's upload page. The private part of the address is the client's key:
// it shows only this client's requests, and only lets them add files.
(() => {
  const $ = (id) => document.getElementById(id);
  const token = /\/c\/([A-Za-z0-9_-]{30,64})$/.exec(location.pathname)?.[1] ?? null;
  const DEMO = !token && (location.hash === '#demo' || location.hostname.endsWith('github.io'));
  const API = token ? new URL(`../api/portal/${token}`, location.href).href : null;
  let view = null;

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
  const nice = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

  async function call(path = '', { method = 'GET', body, headers = {} } = {}) {
    if (DEMO) return demoCall(path, method, body, headers);
    const res = await fetch(`${API}${path}`, { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'X-Sheepdog': '1' } : {}), ...headers }, body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}). Please try again.`);
    return data;
  }

  async function load() {
    try { view = await call(); } catch (e) {
      $('loading').hidden = true; $('broken').hidden = false;
      $('broken-msg').textContent = token || DEMO ? e.message : 'This page needs the full link your bookkeeper sent you.';
      return;
    }
    render();
  }

  function render() {
    $('loading').hidden = true; $('page').hidden = false;
    $('demo-note').hidden = !DEMO;
    const firm = view.firm.name || 'your bookkeeper';
    $('firm').textContent = view.firm.name || 'Your bookkeeper';
    $('firm2').textContent = firm;
    $('maxmb').textContent = view.maxMb;
    document.title = `Upload your documents · ${view.firm.name || 'Sheepdog'}`;
    const first = (view.client.contactName || view.client.name).split(/\s+/)[0];
    const waiting = view.items.filter((i) => i.status === 'open');
    $('hello').textContent = waiting.length ? `Hi ${first}, here's what ${firm} needs` : `Thanks, ${first}. You're all done`;
    $('lead').textContent = waiting.length ? `${waiting.length === 1 ? 'One document' : `${waiting.length} documents`} still to send. Tap a box below to choose files, or drag them onto it.` : `${firm} has everything they asked for. You can still add files below if something changes.`;
    const order = { open: 0, 'not-available': 1, received: 2, done: 3 };
    $('items').replaceChildren(...[...view.items].sort((a, b) => order[a.status] - order[b.status] || String(a.dueDate ?? '9').localeCompare(String(b.dueDate ?? '9'))).map(card));
  }

  function chip(i) {
    if (i.status === 'received') return el('span', { class: 'chip got', text: 'Received, thank you' });
    if (i.status === 'done') return el('span', { class: 'chip got', text: 'All done' });
    if (i.status === 'not-available') return el('span', { class: 'chip na', text: 'You don\'t have this' });
    if (!i.dueDate) return el('span', { class: 'chip', text: 'Needed' });
    return i.dueDate < view.today ? el('span', { class: 'chip late', text: `Was due ${nice(i.dueDate)}` }) : el('span', { class: 'chip', text: i.dueDate === view.today ? 'Due today' : `Due ${nice(i.dueDate)}` });
  }

  function card(i) {
    const input = el('input', { type: 'file', multiple: true, id: `f-${i.id}`, 'aria-label': `Choose files for ${i.title}` });
    input.addEventListener('change', () => { upload(i, [...input.files]); input.value = ''; });
    const drop = el('label', { class: 'drop', for: `f-${i.id}` }, el('span', { class: 'btn primary', text: i.files.length ? 'Add more files' : 'Choose files' }), el('span', { class: 'mute small', text: 'or drag them here' }), input);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); upload(i, [...(e.dataTransfer?.files ?? [])]); });
    const missingForm = el('form', { class: 'row', hidden: true, novalidate: true }, el('input', { name: 'note', placeholder: 'Why not? For example, "We closed that account in March."', 'aria-label': 'Why you don\'t have it' }), el('button', { class: 'btn', type: 'submit', text: 'Send' }));
    missingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { view = await call(`/items/${i.id}/missing`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: missingForm.elements.namedItem('note').value }) }); toast('Thanks, we\'ll let them know.'); render(); } catch (err) { toast(err.message); }
    });
    const canAdd = i.status !== 'done';
    return el('section', { class: 'card item', 'aria-label': i.title },
      el('div', { class: 'top' }, el('h2', { text: i.title }), chip(i)),
      i.note ? el('p', { class: 'quiet', text: i.note }) : null,
      i.firmNote ? el('p', { class: 'bookkeeper' }, el('b', { text: 'From your bookkeeper: ' }), i.firmNote) : null,
      i.status === 'not-available' && i.clientNote ? el('p', { class: 'mute small', text: `You said: ${i.clientNote}` }) : null,
      i.files.length ? el('ul', { class: 'files' }, ...i.files.map((f) => el('li', {}, el('span', { text: `${f.name} · ${size(f.size)}` }), f.removable ? el('button', { class: 'btn small', type: 'button', onclick: () => remove(f), text: 'Remove' }) : null))) : null,
      canAdd ? drop : null,
      i.status === 'open' ? el('div', { class: 'actions' }, el('button', { class: 'btn link', type: 'button', onclick: () => { missingForm.hidden = !missingForm.hidden; if (!missingForm.hidden) missingForm.elements.namedItem('note').focus(); }, text: 'I don\'t have this' })) : null,
      missingForm);
  }

  async function upload(item, files) {
    if (!files.length) return;
    const p = $('progress');
    let ok = 0;
    for (const [n, f] of files.entries()) {
      p.textContent = `Uploading ${f.name}${files.length > 1 ? ` (${n + 1} of ${files.length})` : ''}…`;
      if (f.size > view.maxMb * 1048576) { toast(`"${f.name}" is bigger than ${view.maxMb} MB. Split it or send a zip.`); continue; }
      try {
        view = await call(`/items/${item.id}/files`, { method: 'PUT', headers: { 'X-Filename': encodeURIComponent(f.name), 'Content-Type': f.type || 'application/octet-stream' }, body: f });
        ok++;
      } catch (e) { toast(e.message); }
    }
    p.textContent = '';
    if (ok) toast(ok === 1 ? 'Uploaded. Thank you!' : `${ok} files uploaded. Thank you!`);
    render();
  }

  async function remove(f) {
    if (!confirm(`Remove ${f.name}?`)) return;
    try { view = await call(`/files/${f.id}`, { method: 'DELETE' }); render(); } catch (e) { toast(e.message); }
  }

  $('other-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('other-error').hidden = true;
    try { view = await call('/other', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: $('other-title').value }) }); $('other-title').value = ''; render(); toast('Added. Now upload the files to it.'); } catch (err) { $('other-error').textContent = err.message; $('other-error').hidden = false; }
  });

  // ---------- the demo ----------
  let demo = null;
  function demoCall(path, method, body, headers) {
    const today = new Date().toISOString().slice(0, 10);
    const plus = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    demo ??= { firm: { name: 'Northside Books' }, client: { name: 'Riverside Bakery', contactName: 'Maria Lopez' }, today, maxMb: 25, items: [
      { id: 'd1', title: 'December bank statement', note: 'For the business checking account ending 4410.', dueDate: plus(3), status: 'open', files: [] },
      { id: 'd2', title: 'Credit card statement', note: '', dueDate: plus(-2), status: 'open', files: [], firmNote: '' },
      { id: 'd3', title: 'Payroll report for December', note: '', dueDate: plus(3), status: 'received', files: [{ id: 'f1', name: 'Payroll Dec.pdf', size: 184320, at: new Date().toISOString(), removable: true }] },
    ] };
    let m;
    if (!path) return JSON.parse(JSON.stringify(demo));
    if ((m = /^\/items\/(\w+)\/files$/.exec(path))) {
      const i = demo.items.find((x) => x.id === m[1]);
      i.files.push({ id: `f${Date.now()}`, name: decodeURIComponent(headers['X-Filename']), size: body.size ?? 1000, at: new Date().toISOString(), removable: true });
      i.status = 'received';
      return JSON.parse(JSON.stringify(demo));
    }
    if ((m = /^\/items\/(\w+)\/missing$/.exec(path))) {
      const note = JSON.parse(body).note.trim();
      if (!note) throw new Error('Tell your bookkeeper why, in a few words.');
      Object.assign(demo.items.find((x) => x.id === m[1]), { status: 'not-available', clientNote: note });
      return JSON.parse(JSON.stringify(demo));
    }
    if (path === '/other') {
      const title = JSON.parse(body).title.trim();
      if (!title) throw new Error('Say what you\'re sending, like "Receipts from the trade show".');
      demo.items.push({ id: `d${Date.now()}`, title, note: '', dueDate: null, status: 'open', files: [] });
      return JSON.parse(JSON.stringify(demo));
    }
    if ((m = /^\/files\/(\w+)$/.exec(path))) {
      for (const i of demo.items) { i.files = i.files.filter((f) => f.id !== m[1]); if (!i.files.length && i.status === 'received') i.status = 'open'; }
      return JSON.parse(JSON.stringify(demo));
    }
    throw new Error('The demo can\'t do that.');
  }

  load();
})();
