# Helping with Biscuit CRM

Thanks for having a look! You don't need to be an expert. Telling me a screen is confusing is just as useful as sending code.

## Ways to help

- **Try it and tell me what's wrong.** [Report a problem](https://github.com/b1scu1td3stroy3r/Biscuit-CRM/issues/new/choose) with what you did and what happened.
- **Try to break it.** See [testing security](#testing-security) first.
- **Fix something small.** Issues marked [good first issue](https://github.com/b1scu1td3stroy3r/Biscuit-CRM/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) are a good place to start.

For anything bigger, please open an issue before you write the code, so you don't spend a weekend on something that's already being built.

## Get it running

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 24, which is what the automatic checks use.

Click **Fork** at the top of the repository, then:

```bash
git clone https://github.com/YOUR-USERNAME/Biscuit-CRM.git
cd Biscuit-CRM
npm ci
npm run dev
```

Open <http://localhost:3000>. The first page can take half a minute to appear.

**You don't need any keys or accounts.** Choose **Look around with sample data** for a made-up business, or **Use without a Google or Microsoft account** to start an empty one. Everything stays in your own browser.

You only need keys to work on something that talks to another service, such as Google sign-in. In that case, copy `.env.example` to `.env.local` and fill in the ones you need. Use your own keys, and never commit that file.

## Where things are

| Folder | What's in it |
| :--- | :--- |
| `app/` | Pages, and the few routes that run on the server (`app/api/`) |
| `components/` | The screens |
| `packages/storage/src/` | The rules and sums: invoices, stock, the ledger, syncing |
| `lib/` | Smaller helpers, and sign-in |
| `tests/` | Tests for the rules |
| `e2e/` | Tests that use the real app in a real browser |
| `docs/` | A guide for each part. Start with [architecture.md](docs/architecture.md) |

## Check your change

```bash
npm run typecheck
npx vitest run tests/invoicing.test.ts   # swap in the test file nearest your change
```

`npm run test:run` runs every test, but it can take more than ten minutes. You can leave that to GitHub, which runs the lot on your pull request along with the browser and accessibility checks.

To run one browser test yourself:

```bash
npx playwright install chromium          # once
BISCUIT_BUILD=local npm run build
npx playwright test e2e/lists.spec.ts
```

If you fix a bug, please add a test that fails without your fix.

## Send it in

1. Make a branch, and keep it to one thing.
2. Add only the files you meant to change. Running the app can edit `next-env.d.ts` by itself, so leave that one out.
3. Open a pull request saying what changed, why, and how you checked it. A screenshot helps if it's something you can see.
4. Leave `CHANGELOG.md` and the version number alone. I'll do those when it's merged.

I read every pull request before it goes in. If I ask for changes, it isn't a no.

**Using AI to help is fine**, and I do too. Please say so in the pull request, and make sure you understand what you're sending.

## A few rules

- **It stays free.** Nothing that needs a paid service, and no add-ons or marketplace.
- **People's data stays theirs.** Nothing that sends business records to a server of ours, and no tracking.
- **Made-up data only** in tests, screenshots and issues. Never a real customer's details.
- **Plain English on screen.** Write it how you'd say it to someone who runs a small business.
- **Everyone can use it.** It needs to work with a keyboard, a screen reader, a phone, and in light and dark. See [accessibility.md](docs/accessibility.md).
- **Ask first** before changing how data is stored, the accounting or VAT sums, sign-in, or adding a package.

## Testing security

Please run your own copy as above, with made-up data. Real businesses use the live site, so don't scan it, flood it, or try to reach anyone else's data.

Found something? **Don't open a public issue.** [Report it privately](https://github.com/b1scu1td3stroy3r/Biscuit-CRM/security/advisories/new). [SECURITY.md](SECURITY.md) says what's in scope, and the [threat model](docs/threat-model.md) lists the gaps I already know about.

## Licence

Biscuit CRM uses the [MIT licence](LICENSE). By sending a change, you agree it can be shared under the same one.
