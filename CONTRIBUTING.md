# Contributing to Sheepdog

Thanks for helping. Sheepdog handles clients' financial documents. Changes that keep files private, reminders polite and the client's side simple enough for anyone are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install: Sheepdog uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # run the tests (they use a pretend email service)
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the firm's dashboard, each client's upload page, uploads and downloads. |
| `src/store.js` | Clients, requests, files and activity, kept as JSON files with uploads on disk. |
| `src/reminders.js` | Works out who needs a reminder and when, and writes the email. |
| `src/email.js` | Sends email through Resend or Postmark. |
| `src/files.js` | Checks uploads: size, type and safe file names. |
| `src/auth.js` | The dashboard password and sign-in sessions. |
| `site/app/` | The firm's dashboard, and the demo. |
| `site/portal/` | The client's upload page. |
| `test/` | Tests using Node's built-in test runner and a pretend email service. |

## Guidelines

- **Clients' files stay private.** Only the firm can download them, never the upload page, and each client's link opens only that client's page.
- **Polite, and never too often.** Reminders stop as soon as everything arrives, and never go out more than the firm allows.
- **Simple for clients.** Anyone should be able to use the upload page on a phone, with no account and no instructions.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
