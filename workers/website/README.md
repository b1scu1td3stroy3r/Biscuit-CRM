# Your website, updated with one button

A small Cloudflare Worker that shows your [website](../../docs/website.md) and lets Biscuit CRM update it. It's separate from the webhook relay and the customer portal, and it's free. Visitors only get plain files, which don't count towards Cloudflare's daily limit.

You don't need this. You can also download your website from Biscuit CRM and upload it anywhere.

**Run on a real Cloudflare account** on 1 January 2027, with a made-up business: updates, a connection cut part way, two people at once, attacks with and without the token, and a deleted key. Not used by a real business yet.

## Set it up

About 20 minutes, once. You need [Node.js](https://nodejs.org) 22 or later, and a copy of this repository.

1. Turn on two-factor sign-in for your Cloudflare account. Whoever controls it controls your website.
2. In this folder, run:

   ```bash
   cp wrangler.toml.example wrangler.toml
   npx wrangler deploy
   ```

   Note the address it gives you, ending in `.workers.dev`. It shows "Nothing here yet" for now.
3. **Make the key.** In the Cloudflare dashboard, open **Manage Account → Account API Tokens** and create one. Set its scope to **Specified Workers**, choose only **biscuit-website**, with the **Editor** role, and add nothing else. If you give it an end date, put that date in your calendar. Copy it.
4. Run `bash set-keys.sh`. It asks for your account ID, which is in the dashboard's address after `dash.cloudflare.com/`, and the key. Nothing shows as you paste the key. Then close the page that shows it.
5. In Biscuit CRM, open Marketing → Website → **Check and publish → Update it with one button instead**. Paste the address, and the token from `biscuit-website-key.txt`. Press **Connect**, then delete that file.
6. Press **Update my website**.

Biscuit CRM won't connect if the key can do more than change this Worker. Never paste the key into Biscuit CRM, a chat or GitHub.

## Your own web address

Your web address has to be on Cloudflare first, and [moving it can stop your email](../../docs/website.md#your-own-web-address). Then open the Worker in the dashboard, and add the address under its domains. Biscuit CRM goes on using the `.workers.dev` address to update it, so leave that switched on.

## If something changes

- **The token got out:** delete `biscuit-website-key.txt` if it's still there, run `set-keys.sh` again, and connect Biscuit CRM with the new one. The old one stops working at once. You need the key again, so make a new one and delete the old.
- **The key ran out or was deleted:** the website stays up, but can't be updated. Make a new key and do the same.
- **There's a new version of this folder:** run `npx wrangler deploy`, then press **Update my website** straight away. Your website shows "Nothing here yet" in between.

## What each part can do

| Has | Can |
| :--- | :--- |
| The Cloudflare key, on this Worker only | Change this Worker. Biscuit CRM is never told it |
| The publishing token, in Biscuit CRM | Replace the website's files. It can't change the code, the safety settings or the key |
| A visitor | Read the pages |

Someone who stole the token could put up a false page, but not one that runs code or has a form that sends anything. A link to somewhere else would still work. Biscuit CRM says when the website isn't what it last put there, though someone who knows how it works could hide that. If you're unsure, look at the website.

## Addresses

All need the publishing token.

| Address | What it does |
| :--- | :--- |
| `GET /_publish/site` | Says which version is up. With `?check`, also whether the key is safe |
| `POST /_publish/start` | Takes the list of files, and says which ones to send |
| `POST /_publish/files` | Passes some files to Cloudflare |
| `POST /_publish/finish` | Puts them live, all at once |

## Try it on your own computer

`npx wrangler dev` shows the page. Updating it needs Cloudflare.
