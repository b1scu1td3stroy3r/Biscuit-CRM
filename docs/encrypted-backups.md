# Encrypted backups

Backups are ordinary files unless you encrypt them, so anyone who can open the Drive, OneDrive, folder or server they're kept in can read your whole business. With encryption on, they need your passphrase or recovery key as well.

It's off until you turn it on, and set per browser: **Backups → Encrypt my backups**.

## Turning it on

1. **Choose a passphrase** of at least 15 characters. Four or five words that don't go together work well.
2. **Save the recovery key.** It's shown once. Print it or write it down, and keep it away from the computer and from the place the backups go.
3. **Type both back.** Biscuit CRM makes a test backup and opens it with each one. Nothing is switched on unless both work.

Then press **Back up now**. Once there's an encrypted backup, **Bin the readable backups** moves the old ones to the bin. Empty the bin yourself.

> **If you lose the passphrase and the recovery key, nobody can open the backups.** There is no reset. If your records are still in the browser, choose **Change passphrase** straight away to start again with a new key.

**Check I still know it** tests your passphrase without restoring anything. It's worth doing every so often.

## What changes

- Backups to Google Drive, OneDrive, a folder and your own server are all encrypted, and so is **Download a backup file**, including the copy made before a restore.
- Automatic backups carry on without asking for the passphrase. Restoring always asks.
- Customers are no longer copied to the Google Sheet in your Drive, unless you choose to keep it, and nor is the activity sheet. Encrypting a backup is no use with every customer in a spreadsheet beside it. Sheets already there stay until you delete them.
- Restoring into a new browser carries on encrypting there with the same passphrase.
- A new browser won't add a readable backup to a place where the backups are encrypted.
- If this browser's copy of the key is damaged, backing up stops and says so. It never falls back to a readable file.

**More than one computer?** Turn it on in each. A computer that was already backing up without encryption carries on doing that, so its backups aren't silently stopped. **All backups** shows which are encrypted and which are readable.

**Changing the passphrase** makes a new key and a new recovery key. Older backups still need the old ones, so keep those for as long as you keep the backups.

## What it doesn't cover

- **Records in this browser.** They aren't encrypted by this. Turn on your computer's own disk encryption (BitLocker, FileVault or LUKS).
- **Team sync.** Shared spaces are readable by everyone who can open them. That's how colleagues' computers read them.
- **Documents, call recordings and exports** you save elsewhere.
- **Backups made before,** including copies in a bin or in the storage provider's version history.
- **Going back in time.** Someone who can write to the folder can delete newer backups or put an old one back. They can't change one. Biscuit CRM shows the date from inside the backup, which can't be altered, so check it before restoring.
- **A computer that's been taken over.** Malware or a bad browser extension can read what Biscuit CRM can.

## How it works

For anyone checking it, or who needs to open a backup without Biscuit CRM. `packages/storage/src/backupLock.ts` does all of this with the browser's own Web Crypto.

The file is JSON: `format` (`biscuit-backup-encrypted`), `formatVersion` (`1`), `header` (JSON kept as text) and `data` (base64).

1. A random 256-bit **backup key** encrypts each backup with AES-256-GCM and a new random 96-bit IV (`header.iv`). `data` is the ciphertext followed by the 16-byte tag. The additional data is `biscuit-backup-encrypted/1/` followed by the exact text of `header`, so the header can't be changed either.
2. The backup key is in the header twice, each time encrypted with AES-256-GCM. The additional data is `biscuit-backup-key/1/<keyId>/passphrase` or `.../recovery`.
   - `header.passphrase`: under a key from the passphrase (trimmed, Unicode NFKC), by PBKDF2-SHA-256 with the given `salt` and 600,000 `rounds`.
   - `header.recovery`: under a key from the recovery key's 160 random bits, by HKDF-SHA-256 with the given `salt` and the info `biscuit-backup-recovery`. The recovery key is those bits in Crockford base32, then four letters that catch typing mistakes.
3. The browser keeps the backup key as a Web Crypto key that can only encrypt and can't be exported. It's left out of backups.

The decrypted text is an ordinary Biscuit CRM backup. `tests/backupLock.test.ts` opens one with Node's own crypto library from the description above, to prove it can be done without Biscuit CRM.

Files that claim an unreasonable number of rounds are refused, so a planted file can't freeze the browser. An unencrypted file named as an encrypted one is refused too.
