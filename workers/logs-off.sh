# Used by each Worker's set-keys.sh, from its own folder. Stops unless wrangler.toml turns Cloudflare's logs off:
# [observability] must say enabled = false, and nothing under it may turn any back on.
awk '/^[[:space:]]*\[/ { part = $0; gsub(/[][[:space:]]/, "", part); sub(/#.*/, "", part) }
     part ~ /^observability(\.|$)/ && /^[[:space:]]*enabled[[:space:]]*=/ { if (/=[[:space:]]*false/) { if (part == "observability") off = 1 } else on = 1 }
     END { exit !(off && !on) }' wrangler.toml || {
  echo "Turn Cloudflare's logs off first. They can hold customers' email and IP addresses."
  printf 'Add this to the end of wrangler.toml, run "npx wrangler deploy", then run this again:\n\n[observability]\nenabled = false\n'
  exit 1; }
