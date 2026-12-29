#!/usr/bin/env bash
# Gives your website its Cloudflare key, and makes the publishing token that Biscuit uses.
# The key isn't shown, saved or put in a command. The token is saved in biscuit-website-key.txt in your home folder.
#
# Running it again replaces both, and the old token stops working at once. The website stays up.
set -euo pipefail
cd "$(dirname "$0")"
[ -f wrangler.toml ] || { echo "Copy wrangler.toml.example to wrangler.toml and deploy first."; exit 1; }
. ../logs-off.sh
grep -Eq '^[[:space:]]*no_bundle[[:space:]]*=[[:space:]]*true' wrangler.toml || { echo 'Add "no_bundle = true" to wrangler.toml, above [assets], run "npx wrangler deploy", then run this again.'; exit 1; }
name=$(sed -nE 's/^[[:space:]]*name[[:space:]]*=[[:space:]]*"([a-z0-9-]+)".*/\1/p' wrangler.toml | head -n 1)
[ -n "$name" ] || { echo "wrangler.toml needs a name, in small letters, numbers and dashes."; exit 1; }
out="$HOME/biscuit-website-key.txt"
[ -e "$out" ] && { echo "$out already exists, so nothing was changed. Delete it first if you want a new token."; exit 1; }
read -rp "Your Cloudflare account ID (32 letters and numbers): " account
account=$(printf '%s' "$account" | tr -d '[:space:]')
[[ "$account" =~ ^[0-9a-fA-F]{32}$ ]] || { echo "That isn't an account ID. It's in the dashboard's address, after dash.cloudflare.com/."; exit 1; }
read -rsp "The key for $name only (nothing shows as you paste it): " key; echo
key=$(printf '%s' "$key" | tr -d '[:space:]')
[ -n "$key" ] || { echo "No key, so nothing was changed."; exit 1; }
token=$(openssl rand -hex 32)
put() { printf '%s' "$2" | npx --yes wrangler@4 secret put "$1" >/dev/null 2>&1 || { rm -f "$out"; echo "$1 could not be set. Are you signed in, and is the website deployed?"; exit 1; }; }
( umask 077; printf 'PUBLISH_TOKEN\n%s\n' "$token" > "$out" )
put CLOUDFLARE_ACCOUNT "$account"
put WORKER_NAME "$name"
put CLOUDFLARE_KEY "$key"
put PUBLISH_TOKEN "$token"
echo "Saved in $out."
