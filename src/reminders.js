// Works out when a client is due a reminder, and writes the email.
// Reminders only cover items still waiting, stop the moment everything arrives,
// go out at most once a day, and stop after the limit the firm sets.

const DAY = 86400000;

/** Today's date (YYYY-MM-DD) and hour in a time zone. */
export function localNow(ms, timeZone = 'UTC') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
export const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const niceDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export const DEFAULT_REMINDERS = { beforeDays: 3, onDue: true, everyDaysOverdue: 3, maxReminders: 5, hour: 9 };

/** Items the client still owes: not uploaded, not marked unavailable, not accepted. */
export const waiting = (items) => items.filter((i) => i.status === 'open');

/**
 * Which reminder, if any, a client should get today: 'before', 'due' or 'overdue'.
 * `sent` is the client's email log, newest first.
 */
export function reminderDue({ client, items, sent, settings, today }) {
  if (client.archived || client.paused || !client.email) return null;
  const open = waiting(items).filter((i) => i.dueDate);
  if (!open.length) return null;
  if (sent.some((s) => s.at.slice(0, 10) === today)) return null; // one email a day at most
  const since = open.reduce((a, i) => (i.createdAt < a ? i.createdAt : a), open[0].createdAt);
  const reminders = sent.filter((s) => s.kind !== 'request' && s.at >= since && s.ok);
  if (reminders.length >= settings.maxReminders) return null;
  const due = open.map((i) => i.dueDate).sort()[0];
  const diff = daysBetween(today, due); // days until the earliest due date
  if (settings.beforeDays > 0 && diff === settings.beforeDays) return 'before';
  if (settings.onDue && diff === 0) return 'due';
  if (diff < 0 && settings.everyDaysOverdue > 0 && -diff % settings.everyDaysOverdue === 0) return 'overdue';
  return null;
}

/** The email for a request or a reminder, in plain text. */
export function writeEmail(kind, { firm, client, items, link, today, reason }) {
  const first = (client.contactName || client.name).split(/\s+/)[0];
  const open = kind === 'again' ? items : waiting(items);
  const list = open.map((i) => `- ${i.title}${i.dueDate ? ` (${i.dueDate < today ? 'was due' : 'due'} ${niceDate(i.dueDate)})` : ''}`).join('\n');
  const n = open.length;
  const what = n === 1 ? open[0].title : `${n} documents`;
  const subject = {
    request: `Documents we need from you, ${first}`,
    before: `A reminder: ${what} due ${niceDate(open.map((i) => i.dueDate).filter(Boolean).sort()[0] ?? today)}`,
    due: `Due today: ${what}`,
    overdue: `Still needed: ${what}`,
    again: `We need another look at ${what}`,
  }[kind];
  const intro = {
    request: `To keep your books up to date, we need ${n === 1 ? 'a document' : 'a few documents'} from you:`,
    before: 'A friendly reminder that we still need:',
    due: 'Just a reminder that these are due today:',
    overdue: 'We\'re still waiting for these. Could you send them when you get a moment?',
    again: `We need ${n === 1 ? 'this one' : 'these'} again${reason ? `: ${reason}` : '.'}`,
  }[kind];
  const text = `Hi ${first},

${intro}

${list}

You can upload ${n === 1 ? 'it' : 'them'} here, from your phone or computer, with no account needed:
${link}

If you don't have one of these, you can tell us on the same page.

Thanks,
${firm.signature || firm.name || 'Your bookkeeper'}
`;
  return { subject, text };
}
