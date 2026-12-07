#!/usr/bin/env bash
# Reports how many rows each table exposes to an ANONYMOUS caller (public
# key only, no login). After the security lockdown every line should read
# "0 rows". Read-only: it asks for counts with limit=0 and fetches no data.
#
#   bash scripts/check-anon-access.sh
set -uo pipefail
CFG="$(dirname "$0")/../js/supabase-config.js"
URL=$(grep -oE "https://[a-z0-9]+\.supabase\.co" "$CFG" | head -1)
KEY=$(grep -oE "anonKey: *'[^']+'" "$CFG" | sed -E "s/anonKey: *'([^']+)'/\1/")
TABLES=$(grep -oE "^ +[a-z_]+: +'[a-z_]+'," "$CFG" | grep -v 'bucket' | sed -E "s/.*'([a-z_]+)',/\1/" | sort -u)
TABLES="$TABLES app_settings"

fail=0
for t in $TABLES; do
  hdr=$(curl -s -o /dev/null -D - "$URL/rest/v1/$t?select=*&limit=0" \
        -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Prefer: count=exact" | tr -d '\r')
  status=$(echo "$hdr" | awk 'NR==1{print $2}')
  range=$(echo "$hdr" | grep -i '^content-range' | sed -E 's/.*\/([0-9*]+).*/\1/' || true)
  if [ "$status" = "200" ] || [ "$status" = "206" ]; then
    n=${range:-?}
    if [ "$n" != "0" ]; then fail=1; flag="  <-- EXPOSED"; else flag=""; fi
    printf "%-18s %s rows%s\n" "$t" "$n" "$flag"
  else
    printf "%-18s HTTP %s (no anonymous access)\n" "$t" "$status"
  fi
done

echo
signup=$(curl -s "$URL/auth/v1/settings" -H "apikey: $KEY")
echo "$signup" | grep -q '"mailer_autoconfirm":true' \
  && { echo "WARNING: email auto-confirm is ON - turn on 'Confirm email' (docs/SECURITY.md)"; fail=1; } \
  || echo "Email confirmation: on"
exit $fail
