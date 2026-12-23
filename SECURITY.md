# Security policy

Biscuit handles business records, so security reports are welcome and taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through GitHub: go to the repository's **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, and what an attacker could do with it. I aim to reply within 7 days and to agree a disclosure date with you. Biscuit is a free, open-source project, so there is no paid bounty, but reporters are credited in the release notes unless they prefer not to be.

## Scope

In scope: this repository and the demo at https://biscuit-crm-six.vercel.app.

Out of scope: Google, Microsoft, Stripe and other providers' own services; denial of service; social engineering; and findings that need a compromised device or browser.

Test only with your own accounts and data. Never access other people's data.

## Supported versions

Only the latest commit on `main` is supported until the first stable release.

## How Biscuit is designed

See [docs/threat-model.md](docs/threat-model.md) for assets, trust boundaries, threats and the gaps that are still open, and [docs/architecture.md](docs/architecture.md) for the security requirements.

## Known issues

These are tracked openly rather than hidden:

| Issue | Severity | Status |
| :--- | :--- | :--- |
| Role checks run in the browser and are not yet a security boundary | High | In progress: the sync engine enforces per-department spaces through the cloud's own sharing ([docs/sync-and-access.md](docs/sync-and-access.md)); the Google and Microsoft adapters are next |
| Next.js advisory, and postcss through Next.js; the fix is a major upgrade to Next.js 16 | Moderate, high | Planned |
| The Google access token is kept in localStorage | Medium | Planned: Google sign-in moves to the server flow Microsoft now uses |
| The Mailchimp API key is kept in localStorage | Medium | Planned |
