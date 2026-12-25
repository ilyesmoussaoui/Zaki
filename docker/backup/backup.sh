#!/bin/sh
# Backups of a customer's server: the database and the files (scanned proofs, archived PDFs).
#   backup.sh                every night at BACKUP_HOUR
#   backup.sh now [label]    at once
#   backup.sh check <name>   verifies one
#   backup.sh restore <name> replaces the database and the files. The application must be stopped
#   backup.sh undo <name>    the same after a failed update. Only while nobody could work since
# The server's own key and position (/node) are left out on purpose: a restored server must be
# activated again, so that two machines never continue the same invoice series.
set -eu
export PGHOST=postgres PGUSER=postgres PGDATABASE=zaki
PGPASSWORD="$(cat /run/secrets/db_superuser_password)"
export PGPASSWORD

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# Read by the application, which shows the last backup and reports it to the vendor.
note() { # <at> <bytes> <failedAt or null>
  [ -d /node ] || return 0
  printf '{"at":"%s","sizeBytes":%s,"failedAt":%s}\n' "$1" "$2" "$3" > /node/backup.json.part
  chmod 0644 /node/backup.json.part
  mv /node/backup.json.part /node/backup.json
}
last_field() { sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\).*/\1/p" /node/backup.json 2> /dev/null; }

run_backup() { # [label]
  name="zaki-$(date +%Y%m%d-%H%M%S)${1:+-$1}"
  tmp="/backups/.partial-$name"
  if mkdir -p "$tmp" &&
    pg_dump --format=custom --compress=6 --file="$tmp/zaki.dump" &&
    pg_restore --list "$tmp/zaki.dump" > /dev/null &&
    tar -czf "$tmp/files.tar.gz" -C /files . &&
    (cd "$tmp" && sha256sum zaki.dump files.tar.gz > SHA256SUMS) &&
    sync && mv "$tmp" "/backups/$name"; then
    note "$(now)" "$(($(du -sk "/backups/$name" | cut -f1) * 1024))" null
    echo "$name"
  else
    rm -rf "$tmp"
    at="$(last_field at)"
    note "${at:-1970-01-01T00:00:00Z}" "$(last_field sizeBytes | grep . || echo 0)" "\"$(now)\""
    echo "BACKUP FAILED" >&2
    return 1
  fi
}

check() {
  case "$1" in '' | */* | .*) echo "Not a backup name: $1" >&2 && return 1 ;; esac
  (cd "/backups/$1" && sha256sum -c SHA256SUMS > /dev/null) &&
    pg_restore --list "/backups/$1/zaki.dump" > /dev/null &&
    tar -tzf "/backups/$1/files.tar.gz" > /dev/null
}

restore() {
  check "$1"
  # Beside the current one first: a failure half-way leaves the server as it was.
  psql -d postgres -q -v ON_ERROR_STOP=1 -c 'DROP DATABASE IF EXISTS zaki_incoming WITH (FORCE)'
  current="$(psql -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'zaki'")"
  if [ "$current" = 1 ]; then
    psql -d postgres -q -v ON_ERROR_STOP=1 -c 'DROP DATABASE IF EXISTS zaki_previous WITH (FORCE)' \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'zaki'" > /dev/null
    psql -d postgres -q -v ON_ERROR_STOP=1 -c 'ALTER DATABASE zaki RENAME TO zaki_previous'
  fi
  if pg_restore --create --exit-on-error -d postgres "/backups/$1/zaki.dump"; then
    psql -d postgres -q -c 'DROP DATABASE IF EXISTS zaki_previous WITH (FORCE)'
  else
    psql -d postgres -q -c 'DROP DATABASE IF EXISTS zaki WITH (FORCE)'
    [ "$current" != 1 ] || psql -d postgres -q -c 'ALTER DATABASE zaki_previous RENAME TO zaki'
    echo "RESTORE FAILED: the previous database is back in place" >&2
    return 1
  fi
  # Files are never changed once written, so those already here stay as they are.
  tar -xzf "/backups/$1/files.tar.gz" -C /files
  echo "Restored $1"
}

# The server asks for a new activation when its database is not the one it was activated with.
# `undo` vouches for the restored one: it holds everything, because nobody worked in between.
undo() {
  restore "$1"
  [ -f /node/database ] || return 0
  id="$(psql -v ON_ERROR_STOP=1 -Atc "SELECT (SELECT system_identifier FROM pg_control_system())::text || '/' || oid
    FROM pg_database WHERE datname = 'zaki'")"
  printf '%s' "$id" > /node/database.part
  chmod 0644 /node/database.part
  mv /node/database.part /node/database
}

nightly() {
  while true; do
    if [ "$(date +%-H)" = "${BACKUP_HOUR:-21}" ] &&
      [ -z "$(find /backups -maxdepth 1 -name "zaki-$(date +%Y%m%d)-??????")" ]; then
      # Old copies go only after a new one succeeded.
      if run_backup; then
        find /backups -maxdepth 1 -type d -name 'zaki-*' \
          -mtime "+${BACKUP_KEEP_DAYS:-30}" -exec rm -rf {} +
      fi
    fi
    sleep 300
  done
}

case "${1:-nightly}" in
  nightly) nightly ;;
  now) run_backup "${2:-}" ;;
  check) check "${2:-}" && echo "$2 is complete" ;;
  restore) restore "${2:-}" ;;
  undo) undo "${2:-}" ;;
  *) sed -n '2,9p' "$0" >&2 && exit 2 ;;
esac
