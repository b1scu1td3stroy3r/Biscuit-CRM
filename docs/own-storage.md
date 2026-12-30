# Your own storage: a folder, a network drive, or your own server

Biscuit CRM normally keeps backups and shared records in your Google Drive or Microsoft OneDrive and SharePoint. A business that wants to keep everything in-house, or doesn't use Google or Microsoft at all, has two other options. They work alongside the cloud (for example, a second backup copy) or instead of it.

| Option | Works on | Needs | Good for |
| :--- | :--- | :--- | :--- |
| **Folder or network drive** | Any copy of Biscuit CRM, including the shared site, in **Chrome or Edge** | A folder on the computer, or a NAS or Windows file share mapped as a drive | Sole traders, offices with a NAS, no cloud account at all |
| **Own server (WebDAV)** | A copy of Biscuit CRM **you run yourself** | Nextcloud, ownCloud, Synology or QNAP WebDAV, or a web server with WebDAV | Businesses already running their own file server |

## Using Biscuit CRM without a Google or Microsoft account

On the sign-in page choose **Use without a Google or Microsoft account**, enter your name, and say whether it's just you (you get full control, as a sole trader) or you work in a team (pick your department). Your records stay in this browser; add a folder or server for backups and sharing straight away.

**Set a passcode when Biscuit CRM offers.** It's on the setup checklist, and Biscuit CRM asks again the next time you open it with records saved. A typed name proves nothing, so without one anyone using the same browser can type your name and open your data. With one, Biscuit CRM asks for it every time that name signs in. You can set or change it later under Backups → Screen lock. It can't be reset: if you forget it, sign in with a different name and restore your latest backup. It doesn't encrypt your data.

If your business runs its own server, sign in with that instead ([below](#4-sign-in-with-it)): your server checks who you are.

Email still works without an account: invoices and reminders are downloaded and opened in your own mail app instead of being sent from Gmail or Outlook.

## Folder or network drive

**Backups:** Backups → **Choose folder**. Biscuit CRM writes verified backups to `Biscuit/Backups` inside it, every ten minutes while open, keeping the newest five and one a day for 14 days. Older ones move to `Biscuit/Backups/Bin`.

**Team sync:** Tools → Team sync → **Folder or network drive** → Choose folder → **Find shared spaces** → create or use a space → switch sync **On**. Everyone who should share records picks **the same network folder** in their own Biscuit CRM. (Biscuit CRM makes a folder called `Biscuit` inside it; choosing that one works too.) Each device writes its own change files, so two people never overwrite each other.

**Backups and team sync use different folders.** Colleagues can open the team folder, and a backup holds records that stay on your device (business details, leave, HR), so Biscuit CRM won't put backups in the team folder or anywhere inside it. Choose a folder only you can open for backups. (Before 24 Dec 2026 the two shared one setting; if you used a folder for team sync then, choose a backup folder again.)

Things to know:

- After restarting the browser, Chrome asks once for permission to use the folder again (Team sync → *Allow access again*, or Backups → *Back up now*). Choose *Allow on every visit* if you don't want to be asked each time. Until then, team sync and automatic backups to the folder wait.
- Who can open the folder is decided by the computer or the network share's permissions. Give each department its own share if they shouldn't see each other's records.
- A folder doesn't record who wrote each file the way Drive and SharePoint do, so Biscuit CRM **signs** every change instead (see [Who wrote what](#who-wrote-what)).
- Firefox and Safari can't use folders this way. Use Chrome or Edge, or the own-server option.

### Network drives on Linux

Chrome and Chromium refuse a share opened from the file manager (`smb://…`), saying the folder "contains system files". The file manager puts it under `/run`, which browsers treat as part of the system. Connect it to an ordinary folder instead, such as one in your home folder (Debian, Ubuntu and similar):

```bash
sudo apt install cifs-utils
mkdir -p ~/biscuit-share
sudo mount -t cifs "//server/share" ~/biscuit-share -o username=YOURNAME,uid=$(id -u),gid=$(id -g)
```

It asks for the share's password. Then choose `biscuit-share` in Biscuit CRM. The connection lasts until you restart the computer; to make it permanent, add it to `/etc/fstab` with a credentials file only root can read, not the password itself.

## Own server (WebDAV)

The shared site at biscuitcrm.app only lets the browser talk to Google, Microsoft, Stripe and the webhook relay. That keeps its security policy strict, so your own server needs **your own copy of Biscuit CRM**. It's free and open source.

### 1. Run your own copy

Either deploy the repository to Vercel (fork it on GitHub, then *Import project* in Vercel), or on your own server:

```bash
git clone https://github.com/b1scu1td3stroy3r/Biscuit-CRM.git && cd Biscuit-CRM
npm install
cp .env.example .env.local     # add your settings
npm run build && npm start     # serves on port 3000; put it behind https
```

You don't need Google, Microsoft or HMRC settings unless you use them. Always set these two in `.env.local`, before building:

- `NEXT_PUBLIC_APP_URL`: the address people type, such as `https://crm.yourcompany.co.uk`. Without it, Biscuit CRM behind a web server refuses its own requests, because they look as if they come from another site.
- `TOKEN_ENCRYPTION_KEY`: from `openssl rand -base64 32`. Without it, Biscuit CRM won't save a Stripe key unless Google or Microsoft sign-in is set up.

### 2. Let Biscuit CRM reach your server

**Easiest: same address.** Serve Biscuit CRM and your WebDAV folder from one address with a reverse proxy, for example `https://biscuit.yourcompany.co.uk/` for Biscuit CRM and `https://biscuit.yourcompany.co.uk/biscuit/` proxied to a shared folder called `biscuit` on the NAS. The browser treats it as Biscuit CRM's own address, so no CORS or extra settings are needed. nginx example:

```nginx
location /biscuit/ {                         # the same path as on the WebDAV server
    proxy_pass https://nas.internal:5006;    # no / at the end
    proxy_set_header Host $http_host;        # the address people use
    client_max_body_size 200m;               # nginx refuses uploads over 1 MB otherwise
    # Check it's really your NAS (nginx doesn't by default):
    proxy_ssl_verify on;
    proxy_ssl_name nas.internal;
    proxy_ssl_trusted_certificate /etc/nginx/nas.crt;   # its certificate, or the CA that signed it
}
location / {
    proxy_pass http://127.0.0.1:3000;        # Biscuit
}
```

**Keep the path and the host the same on both sides**, as above. When Biscuit CRM moves a file (an old backup to the bin, a forged change to `rejected/`), the new name travels in a `Destination` header, which proxies don't rewrite. If the proxy changes the path or host, moves fail: old backups pile up, and a forged file can block someone's changes. The example here did that before 27 December 2026, so if you copied it, please update yours and enter the new address in Biscuit CRM. For Nextcloud, proxy `/remote.php/dav/` and add Biscuit CRM's address to `trusted_domains`.

**Or a separate address.** Add the server to `NEXT_PUBLIC_CSP_CONNECT_EXTRA` before building (for example `NEXT_PUBLIC_CSP_CONNECT_EXTRA="https://cloud.yourcompany.co.uk"`), and allow Biscuit CRM's address in the server's CORS settings: methods `GET PUT PROPFIND MKCOL MOVE DELETE OPTIONS`, headers `Authorization Content-Type Depth Destination Overwrite If-None-Match`. Nextcloud needs an app for CORS on WebDAV (for example *WebAppPassword*); many NAS WebDAV servers can't do CORS, so use the same-address method.

### 3. Connect

Tools → Team sync → **Own server (WebDAV)**: the folder address, your username and an **app password**. Then **Run a live check**. Backups to the server appear in the Backups panel once it's saved.

**Who can open your backups.** Each username's backups go in their own folder, `Biscuit/Backups/<username>-<code>`, and Biscuit CRM only ever offers you your own. That doesn't stop someone reading the files by hand: a backup is a plain file holding everything on your device, including leave, HR and business set-up, and your server decides who can open it. If colleagues use the same server folder, either give each person a private folder as well and sign in with that, or limit each backup folder to its owner on the server. [Encrypt your backups](encrypted-backups.md) and they can't be read without your passphrase, whoever can open the folder.

Backups made before this change sit directly in `Biscuit/Backups`. Biscuit CRM no longer offers them, because it can't tell whose they are. To use one, move the `.json` file and its `.json.sha256` file into your own folder.

### 4. Sign in with it

On the sign-in page choose **Sign in with your own server**, then enter the folder address, your username and app password, your name and your role. Biscuit CRM asks the server to open the folder twice: with your password, which must work, and without one, which must be refused. A folder that anyone can open is turned down, because it can't show who you are.

- The password goes only to your server. It's held in memory and never saved, so Biscuit CRM asks again whenever the page is reloaded or reopened, including once more when signing in switches a shared computer to a different person's data. A browser password manager makes that one click.
- Your data opens only for that exact folder address and username (capital letters count).
- If the server is off you can't sign in, but a page that's already open carries on.
- On a separate address, the server's CORS settings must also cover refused requests (401). In nginx that means `add_header … always`.
- Already have data under a typed name? Sign in with your server, choose **It's my data too**, and enter the passcode if there is one. From then on the typed name no longer opens it.
- If you sign in another way and only use the server for backups or team sync, Biscuit CRM asks for its password once each time the page opens. Both wait until then.

| Server | Folder address looks like |
| :--- | :--- |
| Nextcloud / ownCloud | `https://cloud.example.co.uk/remote.php/dav/files/<username>/` |
| Synology (WebDAV Server package) | `https://nas.example.co.uk:5006/<shared folder>/` |
| QNAP | `https://nas.example.co.uk/webdav/<shared folder>/` |
| TrueNAS (WebDAV app) | `https://nas.example.co.uk:30036/<share name>/` |
| Same-address proxy | `https://biscuit.example.co.uk/<the server's own path>/` |

Things to know:

- Use an app password limited to files, not your main password. Biscuit CRM forgets it when the page closes.
- Leave the username and password out of the address, and enter the folder's final address: Biscuit CRM doesn't follow redirects, so a backup can't be sent on to another server.
- Some servers have one login for everyone (the TrueNAS WebDAV app does). Then anyone can open anyone's backups, and signing in with the server can't tell people apart. [Encrypt your backups](encrypted-backups.md), or use a server with an account each.
- Not every server slows down password guessing. Use a long random app password, and don't open the server to the internet.
- Files are never overwritten: uploads ask the server to refuse a file that already exists.
- As with a folder, the server's accounts and folder permissions decide who sees what, and every change is signed by the device that made it.

## Who wrote what

Google Drive and SharePoint record who wrote every file, and Biscuit CRM relies on that. Folders and WebDAV servers don't, so Biscuit CRM signs instead:

- Each browser has its own signing key (ECDSA P-256). The private half is created so it can't be copied out of the browser.
- The first time a device writes to a space it publishes its public key in `keys/`, once. Files are never overwritten, so that key is the device's key for good.
- Every change file is signed. A file that isn't signed by its device's key (forged, edited afterwards, or written by hand) is never listed or applied; it's ignored and noted in the browser console.
- What's signed includes the space's name, so a genuine change copied from one space into another is refused. That also means **don't rename a space's folder**: create a new space instead.
- Someone who plants a fake file to block a device's next change finds it moved to `rejected/` when that device writes the real one.
- Each person's Biscuit CRM remembers the key it first saw for every device. Even if someone with delete rights replaces a device's key file, colleagues who already know that device reject what follows.
- Team sync → **Devices writing here** lists each device with its owner's name and a short key. Read keys out to each other to be sure.

Change files from before 27 December 2026 don't name their space, so someone who can write to two spaces could copy one across, and someone who can also delete files could swap one in for a newer one. Each computer replaces its own the next time it syncs, going by its own records and not by what's in the file. Any still there on 27 March 2027 aren't read any more. Team sync says whose computer needs opening before then. If it's never opened, a computer that joins later misses what was in those files, but gets everything after them.

If a computer is put back from an older copy, such as a Windows restore or a virtual machine's snapshot, it reads what it had sent since from the shared folder, before replacing anything.

What signing can't do: someone who can delete files in the shared folder can still remove or disrupt files (keep backups on, and give write access only to people who need it), and a brand-new colleague's Biscuit CRM has nothing to compare the first keys it sees against, so it trusts them, just like the first time you meet someone. Comparing keys once in Devices writing here closes that gap.

Checking a signature means downloading the file. Biscuit CRM does that for every file once each time it's opened, and after that only for new or changed ones. Before 29 December 2026 it did it for every file on every sync.

## How it fits

Both options implement the same storage contract as Google Drive and SharePoint (`packages/storage/src/sync/folderStore.ts`, `webdavStore.ts`), pass the same live check, and use the same verified backup routine. Signing: `sync/signing.ts` and `sync/signedFileStore.ts`. Tests: `tests/ownStorage.test.ts`, including forged, unsigned, edited and blocking files, and a replaced key.

## What it has been tested against

Beyond the in-memory tests in `tests/ownStorage.test.ts`, the WebDAV and folder options were run against real software (23 December 2026):

| Set-up | What was checked | Result |
| --- | --- | --- |
| Apache 2.4 `mod_dav` (the WebDAV engine used by Synology's WebDAV Server package), basic auth | Refuses requests without a password; refuses a second upload to the same name (`If-None-Match: *` → 412); live check; backup, verify and restore of 502 records; two devices syncing; a forged change file ignored and moved to `rejected/` | All passed |
| WsgiDAV 4 | Same as above | All passed |
| TrueNAS 27.0.1 in a virtual machine, its WebDAV app over HTTPS, from another computer over Wi-Fi (27 December 2026) | Same as above, plus a backup reaching the bin and a 3 MB file, run directly rather than in a browser | All passed |
| The nginx example above in front of Apache `mod_dav` (27 December 2026) | Same as above, plus old backups reaching the bin and a backup over 1 MB, run directly rather than in a browser | All passed |
| Apache on HTTPS serving `/dav` and proxying Biscuit CRM on the same address (the reverse-proxy set-up above), driven in real Chrome | No-account sign-in, saving the server, live check in the browser, creating a space, **Back up now**, then restoring that backup into a fresh browser profile | All passed, no CSP or console errors |
| Real Chrome, folder option (Chrome's private file system standing in for the folder picker; same File System Access API) | Live check, creating a space, a signed change file and key file written to disk with no private key in it, **Devices writing here**, **Back up now**, and the same signing key still present after Chrome was restarted | All passed |

This was server software, not NAS hardware. To repeat it on your own NAS, enable its WebDAV service, create a share and an app-specific user, then run:

```
REAL_DAV_URL=https://your-nas:5006/biscuit/ REAL_DAV_USER=biscuit REAL_DAV_PASS=app-password npx vitest run tests/realServer.test.ts
```

Use HTTPS: the app password travels with every request.
