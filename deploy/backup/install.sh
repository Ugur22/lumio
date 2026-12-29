#!/bin/sh
# Runs on the server as root (via `make install-backup`). Safe to run again after a change.
set -eu
cd "$(dirname "$0")"

command -v sqlite3 > /dev/null && command -v curl > /dev/null || { echo "missing sqlite3 or curl: sudo apt install -y sqlite3 curl"; exit 1; }
grep -q '^PING_URL=https://' /etc/lumio/backup.env 2> /dev/null || { echo "set PING_URL in /etc/lumio/backup.env first (see Backups in deploy/README.md)"; exit 1; }

install -d -o lumio -g lumio -m 700 /var/backups/lumio
install -m 755 backup.sh /usr/local/bin/lumio-backup
install -m 644 lumio-backup.service lumio-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable lumio-backup.timer
systemctl restart lumio-backup.timer
systemctl list-timers lumio-backup.timer --no-pager
