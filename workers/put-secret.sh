# Used by each Worker's set-keys.sh. Cloudflare's tool needs Node.js 22 or later.
major=$(node -v 2>/dev/null | sed -nE 's/^v([0-9]+).*/\1/p' || true)
[ "${major:-0}" -ge 22 ] || { echo "Cloudflare's tool needs Node.js 22 or later, and this computer has $([ -n "$major" ] && node -v || echo none). Get it from https://nodejs.org, then run this again. Nothing was changed."; exit 1; }

# put_secret NAME VALUE: gives Cloudflare a secret. If that fails, it says why, without showing the secret.
put_secret() {
  local said
  said=$(printf '%s' "$2" | npx --yes wrangler@4 secret put "$1" 2>&1 >/dev/null) && return 0
  echo "$1 could not be set. Are you signed in, and has this been deployed? Cloudflare's tool said:"
  printf '%s\n' "${said//"$2"/(hidden)}" | grep -v '^[[:space:]]*$' | tail -n 8
  return 1
}
