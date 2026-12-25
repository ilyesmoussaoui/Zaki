#!/bin/sh
# Creates any missing secret. Never overwrites an existing one.
#   generate-secrets.sh             a customer's server
#   generate-secrets.sh cloud       the vendor's cloud, with its two signing keys
#   generate-secrets.sh public-key  on the cloud: writes the public half of the licence key into
#                                   the source, so that the next release trusts it
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
dir="$here/secrets"
if [ "${1:-}" = public-key ]; then
  key="$dir/license_signing_key"
  [ -s "$key" ] || { echo "No licence key here. Run: generate-secrets.sh cloud" >&2; exit 1; }
  id="$(openssl pkey -in "$key" -pubout -outform DER | openssl dgst -sha256 -r | cut -c1-16)"
  target="$here/../apps/api/vendor-keys/$id.pem"
  openssl pkey -in "$key" -pubout -out "$target"
  echo "Public key written to apps/api/vendor-keys/$id.pem"
  exit 0
fi
umask 077
mkdir -p "$dir"
for name in db_superuser_password db_owner_password db_app_password \
  db_platform_password db_readonly_password redis_password session_secret; do
  [ -s "$dir/$name" ] || openssl rand -hex 32 | tr -d '\n' > "$dir/$name"
  # Compose mounts file secrets with host permissions; the containers are not root.
  chmod 0444 "$dir/$name"
done
# Tokens given by Telegram and Meta. Empty until someone pastes them in: that service is then
# simply not offered. See apps/api/src/modules/reports-exports/owner/README.md.
for name in telegram_bot_token whatsapp_token; do
  [ -e "$dir/$name" ] || : > "$dir/$name"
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
