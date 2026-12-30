# Sign out everywhere

For a lost or stolen computer. **More → Sign out everywhere**, or the link beside **Sign out** in the full view.

It ends your Google and Microsoft sign-ins with Biscuit CRM on every computer, whichever of them this one is connected to. You sign in again here afterwards.

## What happens on the other computers

| | Microsoft | Google |
| :--- | :--- | :--- |
| Syncing, backups, email and calendar | Stop within about an hour | Stop within about an hour |
| Biscuit CRM | Goes back to the sign-in page and says why | Says Google has disconnected it. **What's on it can still be seen** |
| Records already there | Stay in the browser | Stay in the browser |

**It can't delete anything from a computer you don't have.** Somebody who gets past its login, and knows how, can read what's kept in its browser. Disk encryption, such as BitLocker or FileVault, is what protects that, so switch it on before you need it.

## What it doesn't end

- **HMRC and Stripe.** Connections made on the lost computer stay until you end them at HMRC and Stripe. Biscuit CRM links to both.
- **Your own server.** Change the password there.
- **Your Google or Microsoft account itself.** Change your password, and use their own page to sign out the lost computer.
- **What a colleague can see.** To take someone out of a team, take away their access to the shared folder.

## How it works

Biscuit CRM's server keeps no list of who's signed in, so there's nothing on it to cross off.

- **Google** ends every token an app has for a person when one is revoked, so Biscuit CRM asks it to.
- **Microsoft's** own way needs an admin, and doesn't work for personal accounts. So Biscuit CRM writes the time in `signed-out.json`, in its own folder in your OneDrive. A sign-in cookie only works through Biscuit CRM's server, which reads that file each time before it hands out an access token, and refuses a sign-in older than the time in it.
- The time you signed in is sealed in with the token, not beside it. Otherwise somebody could put the time from their own sign-in with a stolen token.

## What could go wrong

- An access token already handed out works until it runs out, usually within about an hour. In that time, somebody who has taken it from the browser could also delete `signed-out.json`, and the stolen sign-in would work again. **Changing your Microsoft password as well closes that.**
- If OneDrive can't be reached when a computer asks, it's let carry on, and asked again within five minutes.
- Deleting `signed-out.json` brings back any older sign-in that hasn't been used since.

The code is in `lib/signedOut.ts` and `app/api/auth/everywhere`. It has been tested against stand-ins for Google and Microsoft, not yet with real accounts.
