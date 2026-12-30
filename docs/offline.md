# Opening with no connection

Your records have always been kept on your computer. Now Biscuit CRM itself is too, so it opens when the internet's down, or when the site is.

It's on by itself. A few seconds after Biscuit CRM opens, it saves its own files, about 2 MB, and checks for newer ones each time. **Backups** says whether it's ready, and lets you turn it off, which deletes what it saved.

## What works

- **Everything kept on your computer:** customers, quotes, invoices, jobs, stock, the till, reports and the rest. PDFs too.
- **Your passcode** still locks it.

## What waits until you're back

- Emails, the calendar, sharing with your team, and backups to Google Drive, OneDrive or a server on the internet.
- Card payments, HMRC, Companies House, exchange rates you haven't used yet, and enquiries from your website.
- Reading receipts from a photo. Its files are 15 MB, so they aren't saved. You can type one in.

## Good to know

- **Open it once with a connection first,** and leave it a few seconds.
- **It's for each browser on each computer.** Private windows can't do it.
- **If you sign in with your own server,** Biscuit CRM asks it for your password check each time it opens. So with no internet it opens only if the server's in your building and you can still reach it.
- **Signing in for the first time** needs a connection, unless you use it with just a name.
- **You might be on an older version** until you're back online. With a connection you always get the live one, unless it takes longer than 6 seconds to answer.
- **If you signed out everywhere** from another computer, this one can't know until it's online.
- It isn't saved while you look round the sample business, or if your browser is set to save data.
- Clearing the browser's data for this site deletes your records as well as this. Keep backups.

## How it works

- `scripts/offline-files.mjs` lists the site's program files after each build, with a SHA-256 of each.
- `lib/offline.ts` saves them all in the browser's cache, and checks every one against that list each time. A copy is used only once all of it's there. It keeps the one before as well, for a page that's still open on it.
- `public/sw.js` is the service worker. It handles only the front address and `/_next/static/`: the live site first, and the saved copy if that fails, answers with a server error or is too slow. It never touches `/api`, other pages or other sites.
- The page is saved without cookies, so nothing of anybody's is in it.

The security side is in the [threat model](threat-model.md). Tests are in `tests/offline.test.ts` and `e2e/offline.spec.ts`.
