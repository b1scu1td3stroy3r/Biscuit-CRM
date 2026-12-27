#!/usr/bin/env bash
# Makes the relay's keys on this computer and gives them to Cloudflare. They aren't shown on screen.
# The ones you need are saved in biscuit-relay-keys.txt in your home folder. Paste them in, then delete it.
#
#   bash set-keys.sh           website forms and unsubscribe links
#   bash set-keys.sh --phone   the same, plus incoming-call pop-ups
#
# Running it again makes new keys: the old ones stop working, and anything still waiting can't be read.
set -euo pipefail
cd "$(dirname "$0")"
[ -f wrangler.toml ] || { echo "Copy wrangler.toml.example to wrangler.toml and deploy first."; exit 1; }
# Logs off: true only if [observability] says enabled = false and nothing under it turns any back on.
awk '/^[[:space:]]*\[/ { part = $0; gsub(/[][[:space:]]/, "", part); sub(/#.*/, "", part) }
     part ~ /^observability(\.|$)/ && /^[[:space:]]*enabled[[:space:]]*=/ { if (/=[[:space:]]*false/) { if (part == "observability") off = 1 } else on = 1 }
     END { exit !(off && !on) }' wrangler.toml || {
  echo "Turn Cloudflare's logs off first. They can hold customers' email and IP addresses."
  printf 'Add this to the end of wrangler.toml, run "npx wrangler deploy", then run this again:\n\n[observability]\nenabled = false\n'
  exit 1; }
out="$HOME/biscuit-relay-keys.txt"
[ -e "$out" ] && { echo "$out already exists, so nothing was changed. Delete it first if you want new keys."; exit 1; }
put() { printf '%s' "$2" | npx --yes wrangler@4 secret put "$1" >/dev/null 2>&1 && echo "$1 set" || { echo "$1 could not be set. Are you signed in, and is the relay deployed?"; exit 1; }; }
pull=$(openssl rand -hex 24); store=$(openssl rand -base64 32); phone=$(openssl rand -hex 24)
( umask 077
  printf 'PULL_TOKEN\n%s\n\nSTORAGE_KEY\n%s\n' "$pull" "$store" > "$out"
  if [ "${1:-}" = --phone ]; then printf '\nINBOUND_TOKEN (for your phone system, not Biscuit)\n%s\n' "$phone" >> "$out"; fi )
put SIGNING_SECRET "$(openssl rand -hex 24)"
put PULL_TOKEN "$pull"
put STORAGE_KEY "$store"
if [ "${1:-}" = --phone ]; then put INBOUND_TOKEN "$phone"; fi
echo "Saved in $out. Paste them into Biscuit, then delete that file."
