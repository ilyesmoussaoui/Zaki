#!/usr/bin/env bash
# For the vendor: builds the folder that a customer's server is installed from, or updated with.
#   make-kit.sh <version> [cloud address]
# The kit holds every image, so the server needs no internet and no registry account.
set -euo pipefail
cd "$(dirname "$0")/../.."
version="${1:?Usage: make-kit.sh <version> [cloud address]}"
cloud="${2:-}"
[[ "$version" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Not a version: $version" >&2; exit 2; }
ls apps/api/vendor-keys/*.pem > /dev/null 2>&1 || {
  echo 'No vendor key: run docker/generate-secrets.sh public-key first, on the cloud.' >&2
  exit 1
}
ca=()
[ -z "${BUILD_CA:-}" ] || ca=(--secret "id=build_ca,src=$BUILD_CA")
docker build "${ca[@]}" -t "zaki/api:$version" -f docker/api.Dockerfile .
docker build "${ca[@]}" -t "zaki/web:$version" -f docker/web.Dockerfile --build-arg ZAKI_ROLE=local .

out="dist/zaki-$version"
rm -rf "$out"
mkdir -p "$out/images" "$out/docker/postgres" "$out/docker/backup"
cp docker-compose.yml "$out/"
cp -r docker/postgres/init "$out/docker/postgres/"
cp docker/backup/backup.sh "$out/docker/backup/"
cp docker/generate-secrets.sh "$out/docker/"
cp docker/on-premise/zaki.sh "$out/"
echo "$version" > "$out/version"
[ -z "$cloud" ] || echo "$cloud" > "$out/cloud-address"
docker save "zaki/api:$version" "zaki/web:$version" | gzip -1 > "$out/images/zaki.tar.gz"
mapfile -t others < <(grep -oE 'image: (postgres|redis|gotenberg)[^ ]*' docker-compose.yml | cut -d' ' -f2 | sort -u)
for image in "${others[@]}"; do docker image inspect "$image" > /dev/null 2>&1 || docker pull "$image"; done
docker save "${others[@]}" | gzip -1 > "$out/images/base.tar.gz"
(cd "$out" && find . -type f ! -name SHA256SUMS -exec sha256sum {} + > SHA256SUMS)
du -sh "$out"
