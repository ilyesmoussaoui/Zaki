#!/bin/sh
# Nightly backup of the database and the files (scanned proofs, archived PDFs).
set -eu
export PGHOST=postgres PGUSER=postgres PGDATABASE=zaki
PGPASSWORD="$(cat /run/secrets/db_superuser_password)"
export PGPASSWORD

run_backup() {
  stamp="$(date +%Y%m%d-%H%M%S)"
  tmp="/backups/.partial-$stamp"
  mkdir -p "$tmp" &&
    pg_dump --format=custom --compress=6 --file="$tmp/zaki.dump" &&
    pg_restore --list "$tmp/zaki.dump" > /dev/null &&
    tar -czf "$tmp/files.tar.gz" -C /files . &&
    (cd "$tmp" && sha256sum zaki.dump files.tar.gz > SHA256SUMS) &&
    mv "$tmp" "/backups/zaki-$stamp"
}

while true; do
  if [ "$(date +%-H)" = "${BACKUP_HOUR:-21}" ] &&
    [ -z "$(find /backups -maxdepth 1 -name "zaki-$(date +%Y%m%d)-*")" ]; then
    if run_backup; then
      echo "Backup complete"
      # Old copies go only after a new one succeeded.
      find /backups -maxdepth 1 -type d -name 'zaki-*' \
        -mtime "+${BACKUP_KEEP_DAYS:-30}" -exec rm -rf {} +
    else
      echo "BACKUP FAILED" >&2
      rm -rf /backups/.partial-*
    fi
  fi
  sleep 300
done
