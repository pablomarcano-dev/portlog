#!/usr/bin/env bash
# Use a disposable network, a local TLS certificate and stub upstreams.
set -euo pipefail
cd "$(dirname "$0")/../.."
render=deploy/beta/render.sh
prod=$(awk '/^ *server_name / {sub(/;/,"",$2);print $2;exit}' nginx/conf.d/portlog.conf)
host=beta.example.test
image=nginx:1.31.9-alpine
tmp=$(mktemp -d)
net=portlog-test-$$
edge=$net-proxy
fixture=$net-fixture
compose() {
  if command -v docker-compose >/dev/null; then docker-compose "$@"; else docker compose "$@"; fi
}
beta() {
  BETA_NETWORK="$net" BETA_SLOT=blue compose -p "$net" -f deploy/beta/compose.yml "$@"
}
cleanup() {
  beta down >/dev/null 2>&1 || true
  docker rm -f "$edge" "$fixture" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
if "$render" 'invalid;host' blue || "$render" "$host" invalid; then exit 1; fi
mkdir -p "$tmp/conf" "$tmp/live/$host" "$tmp/live/$prod"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$host" \
  -addext "subjectAltName=DNS:$host,DNS:$prod" -keyout "$tmp/live/$host/privkey.pem" \
  -out "$tmp/live/$host/fullchain.pem" 2>/dev/null
cp "$tmp/live/$host/"*.pem "$tmp/live/$prod/"
cp nginx/conf.d/portlog.conf "$tmp/conf/portlog.conf"
"$render" "$host" acme > "$tmp/conf/zz-portlog-beta.conf"
cat > "$tmp/stub.conf" <<'NGINX'
server {
    listen 80;
    listen 3000;
    location /api/health/ready { return 200 '{"status":"ok"}'; }
    location / { return 200 'original'; }
}
NGINX
docker network create "$net" >/dev/null
docker create --name "$fixture" --network "$net" --network-alias frontend --network-alias backend --network-alias portlog-beta-green "$image" >/dev/null
docker cp "$tmp/stub.conf" "$fixture:/etc/nginx/conf.d/default.conf"
docker start "$fixture" >/dev/null
docker create --name "$edge" --network "$net" -p 127.0.0.1::443 "$image" >/dev/null
docker cp "$tmp/conf/." "$edge:/etc/nginx/conf.d/"
mkdir -p "$tmp/letsencrypt"
cp -R "$tmp/live" "$tmp/letsencrypt/"
docker cp "$tmp/letsencrypt" "$edge:/etc/letsencrypt"
docker start "$edge" >/dev/null
port=$(docker port "$edge" 443/tcp | cut -d: -f2)
get() {
  curl --silent --show-error --max-time 5 --noproxy '*' --cacert "$tmp/live/$host/fullchain.pem" \
    --resolve "$1:$port:127.0.0.1" "https://$1:$port$2" "${@:3}"
}
route() {
  "$render" "$host" "$1" > "$tmp/beta.conf"
  docker cp "$tmp/beta.conf" "$edge:/etc/nginx/conf.d/zz-portlog-beta.conf"
  docker exec "$edge" nginx -t
  docker exec "$edge" nginx -s reload
  sleep 1
  [[ $(get "$prod" /) == original ]]
}
sleep 1
docker exec "$edge" nginx -t
route paused
[[ $(get "$host" / -o /dev/null -w '%{http_code}') == 503 ]]
route blue
[[ $(get "$host" / -o /dev/null -w '%{http_code}') == 502 ]]
beta up -d --wait --wait-timeout 60
route blue
get "$host" /nominations -f | grep -q 'id="root"'
get "$host" /api/health/ready -f | grep -q '"ok"'
[[ $(get "$host" /beta-revision.txt -f) =~ ^[0-9a-f]{40}$ ]]
route green
[[ $(get "$host" /) == original ]]
route blue
get "$host" /login -f | grep -q 'id="root"'
route paused
[[ $(get "$host" /api/health/ready -o /dev/null -w '%{http_code}') == 503 ]]
echo 'Passed TLS, production isolation, unavailable beta, SPA, API, switch-back and pause checks'
