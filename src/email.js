// Sends email through Resend or Postmark, chosen with SHEEPDOG_EMAIL_PROVIDER.
// With neither set, nothing is sent and the dashboard shows the email for you to
// send yourself.

export function makeMailer({ provider, key, from, fetch: doFetch = fetch }) {
  if (!provider || !key || !from) return null;
  if (provider === 'resend') {
    return async ({ to, subject, text, replyTo }) => {
      const res = await doFetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) }) });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    };
  }
  if (provider === 'postmark') {
    return async ({ to, subject, text, replyTo }) => {
      const res = await doFetch('https://api.postmarkapp.com/email', { method: 'POST', headers: { 'X-Postmark-Server-Token': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ From: from, To: to, Subject: subject, TextBody: text, MessageStream: 'outbound', ...(replyTo ? { ReplyTo: replyTo } : {}) }) });
      if (!res.ok) throw new Error(`Postmark answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    };
  }
  throw new Error(`SHEEPDOG_EMAIL_PROVIDER should be resend or postmark, not "${provider}".`);
}
