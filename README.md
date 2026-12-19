<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/sheepdog-logo.svg">
    <img src="assets/brand/sheepdog-logo-on-light.svg" alt="Sheepdog" width="300">
  </picture>
</p>

<p align="center"><b>Stop chasing clients for bank statements.</b><br>Each client gets a private upload page listing exactly what you need, and Sheepdog sends polite reminders until it all arrives. For bookkeeping and accounting firms. You host it.</p>

<p align="center">
  <a href="#install-it"><b>Install it</b></a> ·
  <a href="https://amancollective.github.io/sheepdog/app/">Try the demo</a> ·
  <a href="https://amancollective.github.io/sheepdog/portal/">See a client's page</a> ·
  <a href="#how-to-use-it">How to use it</a>
</p>

![The Sheepdog dashboard listing clients and what each still owes, beside a phone showing a client's upload page.](docs/example.png)

## What it does

Every month you email the same clients for the same documents, then email again, then dig through attachments. Sheepdog does the chasing for you.

- **A page per client.** Each client gets one private link. It lists what you need and by when. They tap an item, pick the file from their phone or computer, and it's done. No account, no password, no app.
- **Reminders that stop on their own.** By default Sheepdog emails a few days before the due date, on the day, and then every few days until the item arrives, up to five reminders. As soon as they upload, the reminders for that item stop. You choose the timing.
- **Monthly requests.** Set up a client's bank and card statements once, and on the 1st of each month Sheepdog asks for last month's.
- **"I don't have this."** Clients can say an item doesn't apply, with a reason, instead of going quiet.
- **Everything in one place.** See who owes what, open or download each file, or download all of a client's files as a zip. If a file is wrong, press **Ask again** and Sheepdog tells them why.
- **A heads-up when files arrive.** Sheepdog emails you a short summary when a client uploads, so you don't have to keep checking.

[Try the demo](https://amancollective.github.io/sheepdog/app/) with made-up clients, and [see what a client sees](https://amancollective.github.io/sheepdog/portal/). Nothing you do in the demo is saved or sent.

## Install it

Pick one way. Sheepdog is a small Node app with no other software to install.

### On Render

1. Fork this repository on GitHub.
2. In [Render](https://render.com), click **New**, then **Blueprint**, and pick your fork. Render reads `render.yaml` and sets everything up, with a disk for your clients' files. The disk needs one of Render's paid plans; on the free plan every upload would be lost when the app restarts.
3. Render asks for four settings. Fill them in as in [Sending emails](#sending-emails), and set `SHEEPDOG_PUBLIC_URL` to your app's address, for example `https://sheepdog-yourfirm.onrender.com`.
4. Open your app's address and sign in. The password is the `SHEEPDOG_PASSWORD` value Render made for you, under **Environment**.

### With Docker

```bash
docker build -t sheepdog .
docker run -d -p 8080:8080 -v sheepdog-data:/data \
  -e SHEEPDOG_PASSWORD='choose-a-long-password' \
  -e SHEEPDOG_PUBLIC_URL='https://docs.yourfirm.com' \
  -e SHEEPDOG_EMAIL_PROVIDER=resend -e SHEEPDOG_EMAIL_KEY='re_...' \
  -e SHEEPDOG_EMAIL_FROM='Your Firm <documents@yourfirm.com>' \
  sheepdog
```

Put it behind HTTPS (for example Caddy or your host's own) before you send clients their links.

### On your own computer, to try it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/sheepdog.git
cd sheepdog
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only opens on the computer running it, and clients can't reach it, so use a server for real clients.

## Sending emails

Sheepdog sends emails through [Resend](https://resend.com) or [Postmark](https://postmarkapp.com). Both have free tiers that cover a small firm.

1. Sign up with one of them and add your firm's domain, following their steps to add the DNS records they give you. This is what stops your reminders landing in spam.
2. Create an API key that can send email.
3. Set these four settings:

| Setting | Example |
| --- | --- |
| `SHEEPDOG_EMAIL_PROVIDER` | `resend` or `postmark` |
| `SHEEPDOG_EMAIL_KEY` | The API key from step 2. |
| `SHEEPDOG_EMAIL_FROM` | `Your Firm <documents@yourfirm.com>`, on the domain you added. |
| `SHEEPDOG_PUBLIC_URL` | The address clients use to reach Sheepdog, so links in emails work. |

Then in Sheepdog's **Settings**, add your firm's name, the address clients' replies should go to, and who should hear when files arrive.

Without an email service, Sheepdog still works: it shows you each email to copy and send yourself, and you can copy a client's link from their page.

## How to use it

1. **Settings.** Add your firm's name, reply-to address, sign-off, time zone and the reminder timing you'd like.
2. **Add a client.** Their name, the email to chase, and what you need: "October bank statement", "Receipts over £100", "Signed engagement letter". Give each item a due date.
3. **Set up monthly items** for the things you need every month. Write `{month}` in the name and Sheepdog fills in the month, for example "{month} bank statement" becomes "November bank statement".
4. **Send the request.** Sheepdog emails the client their link. Reminders follow on their own.
5. **Check the dashboard.** Files come in as they upload. Mark an item **done** once you've checked it, or **Ask again** if it's the wrong file.

Clients can remove a file they uploaded by mistake within a day, unless you've already marked it done.

## Keeping files safe

Your clients' bank statements and tax papers are sensitive, so Sheepdog is careful by default:

- **Private links.** Each client link is long and random, and search engines are told not to index it. Anyone with the link can upload to that client and see what's been sent, so treat it like a password. You can make a new link from the client's page at any time, which stops the old one working.
- **Your server, your files.** Files stay on the server you run, in the data folder. Nothing goes to us or anyone else, apart from emails through the service you chose.
- **Only the file types you'd expect.** PDFs, pictures, spreadsheets, Word documents, CSV and a few more, up to 25 MB each. Web pages and programs are refused.
- **No virus scanning.** Sheepdog doesn't scan files. Open them as carefully as you would an email attachment.
- **Delete files when you're done.** In **Settings**, choose how many days to keep files after an item is marked done. By default Sheepdog keeps them until you delete them.
- **Back it up.** Sheepdog isn't meant to be your archive. Copy finished files into your practice software or document store, and back up the data folder.

## Settings

| Setting | What it does |
| --- | --- |
| `SHEEPDOG_PASSWORD` | Your dashboard password. Needed on any server. |
| `SHEEPDOG_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `SHEEPDOG_PUBLIC_URL` | The address clients use, for links in emails. |
| `SHEEPDOG_EMAIL_PROVIDER`, `SHEEPDOG_EMAIL_KEY`, `SHEEPDOG_EMAIL_FROM` | Your email service, as in [Sending emails](#sending-emails). |
| `SHEEPDOG_DATA_DIR` | Where everything is kept. Default `./data`. |
| `SHEEPDOG_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

## Making changes

```bash
npm test     # client pages, uploads, reminders, monthly requests, emails (to a pretend email service) and clean-up
```

The reminder rules and email wording are in `src/reminders.js`, which is short and easy to change. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Sheepdog is made by **Aman Dudeja**. If you'd like it set up for your firm, or the rest of your finance function handled by a fractional CFO, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Sheepdog is released under the [GNU Affero General Public Licence v3](LICENSE). You can use it for your own firm for free, and change it however you like. If you offer a changed version to other people as a service, you have to share your changes under the same licence. We chose the AGPL because this is a natural product for someone to resell as a hosted service, and we'd like improvements to come back to everyone.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The clients in the demo are made up. The Sheepdog name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially from bookkeepers and accountants who chase documents every month. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
