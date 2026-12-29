#!/bin/sh
# Daily backup of Lumio's database, encrypted keys and provider profiles; started by lumio-backup.timer.
# DEST is outside /var/lib/lumio on purpose: the app container cannot reach it, and pruning cannot touch manual backups.
set -eu
umask 077

DATA=${DATA:-/var/lib/lumio}
DEST=${DEST:-/var/backups/lumio}
KEEP=14
: "${PING_URL:?set PING_URL in /etc/lumio/backup.env}"

partial=$DEST/.partial
final=$DEST/$(date -u +%F)

ping() { curl -fsS -m 10 --retry 3 -o /dev/null "$1" || echo "could not reach the alert service" >&2; }
finish() {
	rc=$?
	trap - EXIT
	if [ "$rc" -eq 0 ]; then ping "$PING_URL"; else
		rm -rf "$partial"
		echo "backup FAILED, older backups were kept" >&2
		ping "$PING_URL/fail"
	fi
	exit "$rc"
}
trap finish EXIT
fail() { echo "$1" >&2; exit 1; }
sql() { sqlite3 -bail -cmd '.timeout 10000' "$@"; }

rm -rf "$partial"
mkdir "$partial"

newest=$(sql "$DATA/lumio.db" 'select max(updated) from chats')
sql "$DATA/lumio.db" ".backup '$partial/lumio.db'"
cp -p "$DATA/secrets.json" "$partial/"
cp -Rp "$DATA/profiles" "$partial/"
if [ -f "$DATA/profiles.json" ]; then cp -p "$DATA/profiles.json" "$partial/"; fi

[ "$(sql "$partial/lumio.db" 'pragma integrity_check')" = ok ] || fail "the database copy is damaged"
# A backup of a damaged database can be an empty file that still passes integrity_check, so look for the chats too.
[ "$(sql "$partial/lumio.db" "select count(*) > 0 and max(updated) >= '$newest' from chats")" = 1 ] || fail "the database copy has no chats or misses the newest ones"
[ "$(sql :memory: "select json_valid(cast(readfile('$partial/secrets.json') as text))")" = 1 ] || fail "the secrets.json copy is not valid JSON"
count=$(sql "$partial/lumio.db" 'select count(*) from chats')

rm -rf "$final"
mv "$partial" "$final"

# Only after a good backup, so a run of failures never eats the old ones. Only folders named exactly YYYY-MM-DD.
ls -1d "$DEST"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do rm -rf "$old"; done

echo "backup ok: $final, $count chats"
