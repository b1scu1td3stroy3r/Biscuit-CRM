#!/usr/bin/env bash
# Makes the portal's publishing token on this computer and gives it to Cloudflare. It isn't shown on screen.
# It's saved in biscuit-portal-key.txt in your home folder.
#
# Running it again makes a new one, and the old one stops working at once. Customers stay signed in.
set -euo pipefail
cd "$(dirname "$0")"
[ -f wrangler.toml ] || { echo "Copy wrangler.toml.example to wrangler.toml and deploy first."; exit 1; }
. ../logs-off.sh
out="$HOME/biscuit-portal-key.txt"
[ -e "$out" ] && { echo "$out already exists, so nothing was changed. Delete it first if you want a new token."; exit 1; }
token=$(openssl rand -hex 32)
( umask 077; printf 'PUBLISH_TOKEN\n%s\n' "$token" > "$out" )
printf '%s' "$token" | npx --yes wrangler@4 secret put PUBLISH_TOKEN >/dev/null 2>&1 || {
  rm -f "$out"; echo "The token could not be set. Are you signed in, and is the portal deployed?"; exit 1; }
echo "Saved in $out."
