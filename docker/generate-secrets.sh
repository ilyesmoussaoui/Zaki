#!/bin/sh
# Creates any missing secret. Never overwrites an existing one.
set -eu
dir="$(cd "$(dirname "$0")" && pwd)/secrets"
umask 077
mkdir -p "$dir"
for name in db_superuser_password db_owner_password db_app_password \
  db_platform_password db_readonly_password redis_password session_secret; do
  [ -s "$dir/$name" ] || openssl rand -hex 32 | tr -d '\n' > "$dir/$name"
  # Compose mounts file secrets with host permissions; the containers are not root.
  chmod 0444 "$dir/$name"
done
# The cloud also signs: licences, and the documents of its own node. A customer's server
# must never hold these keys, so they are created only with: generate-secrets.sh cloud
if [ "${1:-}" = cloud ]; then
  for name in license_signing_key cloud_node_key; do
    [ -s "$dir/$name" ] || openssl genpkey -algorithm ed25519 -out "$dir/$name"
    chmod 0444 "$dir/$name"
  done
fi
chmod 0700 "$dir"
echo "Secrets are in $dir"
