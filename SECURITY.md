# Security policy

Biscuit CRM handles business records, so security reports are welcome and taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through GitHub: go to the repository's **Security** tab and choose **Report a vulnerability**. The live site also publishes this at `/.well-known/security.txt`.

Include what you found, how to reproduce it, and what an attacker could do with it. I aim to reply within 7 days and to agree a disclosure date with you. Biscuit CRM is a free, open-source project, so there is no paid bounty, but reporters are credited in the release notes unless they prefer not to be.

## Scope

In scope: this repository and the demo at https://biscuitcrm.app.

Out of scope: Google, Microsoft, Stripe and other providers' own services; denial of service; social engineering; and findings that need a compromised device or browser.

Test only with your own accounts and data. Never access other people's data.

## Supported versions

Only the latest commit on `main` is supported until the first stable release.

## How Biscuit CRM is designed

See [docs/threat-model.md](docs/threat-model.md) for assets, trust boundaries, threats and the gaps that are still open, and [docs/architecture.md](docs/architecture.md) for the security requirements.

## Known issues

These are tracked openly rather than hidden:

| Issue | Severity | Status |
| :--- | :--- | :--- |
| Role checks run in the browser and only shape the screens | Medium | By design: shared data is protected by Google Drive or SharePoint sharing ([docs/sync-and-access.md](docs/sync-and-access.md)). |
| Backups are readable, and their checksum is kept beside them, unless encryption is turned on | Low | [Encrypted backups](docs/encrypted-backups.md) can't be read or changed without the passphrase or recovery key |
| Pages may connect to any `*.workers.dev` address | Low | Each business runs its own webhook relay there |

Fixed after 0.2.0: the findings of the 27 December 2026 audit, and the one low-severity finding of the external penetration test on 29 December 2026 (old team sync files accepted in any space, with no end date), listed in [CHANGELOG.md](CHANGELOG.md). That one closes fully on 27 March 2027, when files that old stop being read.

Fixed in 0.2.0: cross-site POSTs to `/api/auth/logout` and the Stripe route (now refused centrally), no Content-Security-Policy or framing headers (added), sign-in tokens stored unencrypted in cookies (now encrypted), the unused MD passcode route (removed).
