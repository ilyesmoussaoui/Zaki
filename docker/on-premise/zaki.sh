#!/usr/bin/env bash
# Zaki on a customer's own server. Run `./zaki.sh help`.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" .env 2> /dev/null | tail -1; }
set_setting() {
  local rest
  rest="$(grep -v "^$1=" .env || true)"
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" | sed '/^$/d' > .env.part
  mv .env.part .env
}
confirm() {
  [ "${ZAKI_YES:-}" = 1 ] && return 0
  read -r -p "$1 [yes/no] " answer
  [ "$answer" = yes ] || fail 'Nothing was changed.'
}
backup_job() { docker compose run --rm --no-deps -T backup "$@"; }
installed() { [ -f .env ] || fail 'Zaki is not installed here. Run: ./zaki.sh install'; }

check_machine() {
  command -v docker > /dev/null || fail 'Docker is missing. See https://docs.docker.com/engine/install/'
  command -v openssl > /dev/null || fail 'openssl is missing. Install the package of that name.'
  docker info > /dev/null 2>&1 || fail 'Docker is not running, or this user may not use it.'
  docker compose version > /dev/null 2>&1 || fail 'The "docker compose" plugin is missing.'
  local memory disk
  memory="$(($(docker info --format '{{.MemTotal}}') / 1024 / 1024))"
  disk="$(df -Pm . | awk 'NR == 2 { print $4 }')"
  [ "$memory" -ge 3500 ] || fail "This machine has ${memory} MB of memory. Zaki needs 4 GB, better 8."
  [ "$disk" -ge 15000 ] || fail "Only ${disk} MB are free on this disk. Zaki needs 15 GB, better 50."
  # A quarter for PostgreSQL's own cache, up to 4 GB: the usual starting point.
  shared="$((memory / 4 > 4096 ? 4096 : memory / 4))"
  effective="$((memory / 2))"
}

load_images() { # images travel in the kit, so no internet is needed
  local file
  for file in images/*.tar.gz; do
    [ -f "$file" ] || continue
    say "Loading $(basename "$file")"
    gunzip -c "$file" | docker load
  done
}

start() { docker compose up -d --wait --wait-timeout 300 --no-build; }

cmd_install() {
  [ ! -f .env ] || fail 'Zaki is already installed here. To change its version: ./zaki.sh update'
  check_machine
  local address="${1:-}" cloud="${2-unset}"
  if [ -z "$address" ]; then
    echo 'Name or IP address that the computers of the company will type, for example 192.168.1.10'
    read -r -p 'Address: ' address
  fi
  if [ "$cloud" = unset ]; then cloud="$(cat cloud-address 2> /dev/null || true)"; fi
  [[ "$address" =~ ^[A-Za-z0-9.-]+$ ]] || fail "Not an address: $address"
  cat > .env << EOF
ZAKI_ROLE=local
ZAKI_VERSION=$(cat version)
ZAKI_IMAGE_PREFIX=zaki
SITE_ADDRESS=$address
ZAKI_PUBLIC_URL=https://$address
CADDY_TLS=internal
ZAKI_CLOUD_URL=$cloud
COMPOSE_PROFILES=backup
BACKUP_DIR=./backups
BACKUP_HOUR=21
BACKUP_KEEP_DAYS=30
LOG_LEVEL=info
PG_SHARED_BUFFERS=${shared}MB
PG_EFFECTIVE_CACHE_SIZE=${effective}MB
REDIS_MAXMEMORY=256mb
EOF
  mkdir -p backups
  sh docker/generate-secrets.sh > /dev/null
  load_images
  say 'Starting'
  start
  say "Zaki is running. Open https://$address and type the activation code."
  echo "In the desktop application, type $address and compare the code below."
  echo "A browser trusts the server once this certificate is installed on its computer:"
  cmd_certificate
  echo "Backups go to $(pwd)/backups every night at 21:00. Set BACKUP_DIR in .env to a second disk."
}

cmd_status() {
  installed
  docker compose ps --all --format 'table {{.Service}}\t{{.Status}}'
  echo
  docker compose exec -T api node -e "
    fetch('http://127.0.0.1:3000/api/v1/installation').then((r) => r.json()).then((s) =>
      console.log('Version ' + s.version + ', ' + ({ READY: 'activated for ' + s.company?.name,
        NEW: 'waiting for its activation code', RESTORED: 'restored: waiting for a new activation code' })[s.state]))"
  local last
  last="$(find "$(setting BACKUP_DIR)" -maxdepth 1 -type d -name 'zaki-*' 2> /dev/null | sort | tail -1)"
  echo "Last backup: ${last:-none yet}"
}

cmd_backup() {
  installed
  say 'Backing up'
  backup_job now
}

cmd_restore() {
  installed
  local name="${1:-}" dir
  dir="$(setting BACKUP_DIR)"
  if [ -z "$name" ]; then
    echo 'Which backup? Newest first:'
    find "$dir" -maxdepth 1 -type d -name 'zaki-*' -exec basename {} \; | sort -r | head -20
    fail 'Run: ./zaki.sh restore <name>   or: ./zaki.sh restore from-cloud'
  fi
  if [ "$name" = from-cloud ]; then
    confirm 'The database of THIS server is emptied, then filled again from the cloud. Continue?'
    # Whatever is here is kept, in case the cloud turns out to be the older one.
    if docker compose exec -T postgres pg_isready -q -U postgres; then backup_job now before-refill; fi
    docker compose down
    docker volume ls -q --filter label=com.docker.compose.volume=pg-data \
      --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:-zaki}" | xargs docker volume rm
    start
  else
    [ -d "$dir/$name" ] || fail "There is no backup named $name in $dir"
    backup_job check "$name"
    confirm "The data of this server is replaced by the backup $name. Continue?"
    docker compose stop web api worker
    backup_job restore "$name"
    docker compose up -d --wait --no-build postgres redis
    docker compose run --rm migrate
    start
  fi
  say 'Restored. Ask your vendor for a new activation code, then open the address of this server.'
}

cmd_update() {
  installed
  local kit="${1:-}" old new saved
  [ -f "$kit/version" ] || fail 'Run: ./zaki.sh update <folder of the new version>'
  old="$(setting ZAKI_VERSION)"
  new="$(cat "$kit/version")"
  [ "$old" != "$new" ] || fail "Version $new is already installed."
  say "From version $old to version $new"
  for file in "$kit"/images/*.tar.gz; do
    [ ! -f "$file" ] || gunzip -c "$file" | docker load
  done
  # Nobody writes from here on, so going back loses nothing.
  docker compose stop web api worker
  saved="$(backup_job now "before-$new" | tail -1)" || { start; fail 'The backup failed, so nothing was updated.'; }
  mkdir -p previous
  rm -rf previous/docker previous/docker-compose.yml
  cp -r docker docker-compose.yml previous/
  rm -rf previous/docker/secrets
  (cd "$kit" && tar -cf - --exclude docker/secrets docker docker-compose.yml version zaki.sh) | tar -xf - -C .
  set_setting ZAKI_VERSION "$new"
  if start; then
    say "Version $new is running. The backup $saved was made just before."
    return 0
  fi
  docker compose logs --tail 50 migrate api worker > "update-$new-failed.log" 2>&1 || true
  say "Version $new did not start. Going back to version $old"
  docker compose stop web api worker
  cp -r previous/docker previous/docker-compose.yml .
  echo "$old" > version
  set_setting ZAKI_VERSION "$old"
  backup_job restore "$saved"
  start
  fail "Version $old is running again, with all data. Send update-$new-failed.log to your vendor."
}

cmd_certificate() {
  installed
  docker compose exec -T web cat /data/caddy/pki/authorities/local/root.crt > zaki-certificate.crt
  echo "$(pwd)/zaki-certificate.crt"
  # The desktop application shows the same code, so that nobody connects to a false server.
  echo "Code of this server: $(openssl x509 -in zaki-certificate.crt -outform DER |
    openssl dgst -sha256 -r | cut -c1-20 | tr a-f A-F | sed 's/..../& /g')"
}

cmd_logs() { installed; docker compose logs --tail 200 "$@"; }

cmd_help() {
  cat << 'EOF'
./zaki.sh install [address]       first installation on this server
./zaki.sh status                  what runs, which version, last backup
./zaki.sh backup                  a backup now, besides the one of each night
./zaki.sh restore <backup name>   puts a backup back; the server then needs a new activation code
./zaki.sh restore from-cloud      fills this server again from the cloud's copy
./zaki.sh update <folder>         installs a new version; returns to the old one if it fails
./zaki.sh certificate             writes the certificate for browsers, and shows the server's code
./zaki.sh logs [service]          the last messages, for your vendor
EOF
}

command="${1:-help}"
case "$command" in
  install | status | backup | restore | update | certificate | logs | help) "cmd_$command" "${@:2}" ;;
  *) cmd_help && exit 2 ;;
esac
