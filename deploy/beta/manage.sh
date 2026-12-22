#!/usr/bin/env bash
# Run from the production main checkout. Never execute a script from the beta ref.
set -euo pipefail
cd "$(dirname "$0")/../.."
action=${1:-}
if [[ $action == ssh ]]; then
  [[ ${SSH_ORIGINAL_COMMAND:-} =~ ^beta\ ([0-9a-f]{40})$ ]] || exit 2
  set -- release "${BASH_REMATCH[1]}"
  action=release
fi
exec 9>/run/lock/portlog-beta.lock
flock -n 9 || { echo 'Beta deployment already running' >&2; exit 1; }
# Root-owned file containing BETA_HOST, BETA_NETWORK and ACME_EMAIL.
source /etc/portlog-beta.env
export BETA_NETWORK
dir=deploy/beta
conf=nginx/conf.d/zz-portlog-beta.conf
"$dir/render.sh" "$BETA_HOST" acme >/dev/null
if grep -Fq "server_name $BETA_HOST;" nginx/conf.d/portlog.conf; then
  echo 'Beta must have its own hostname' >&2; exit 1
fi
if [[ -f $conf ]] && ! grep -Fq "server_name $BETA_HOST;" "$conf"; then
  echo 'Existing beta hostname differs' >&2; exit 1
fi
prod() { docker compose -f docker-compose.yml "$@"; }
beta() {
  local slot=$1
  shift
  BETA_SLOT="$slot" docker compose -p "portlog-beta-$slot" -f "$dir/compose.yml" "$@"
}
reload() {
  prod exec -T nginx nginx -t && prod exec -T nginx nginx -s reload
}
request() {
  curl -sS --noproxy '*' --max-time 8 --resolve "$BETA_HOST:443:127.0.0.1" "$@"
}
check() {
  local slot=$1 revision=${2:-} base="https://$BETA_HOST"
  case "$slot" in
    acme) return 0 ;;
    paused) [[ $(request -o /dev/null -w '%{http_code}' "$base/") == 503 ]] ;;
    *) [[ $(request -f "$base/beta-revision.txt") == "$revision" ]] &&
       request -f "$base/login" | grep -q 'id="root"' &&
       request -f "$base/api/health/ready" | grep -q '"ok"' ;;
  esac
}
activate() {
  local slot=$1 revision=${2:-}
  "$dir/render.sh" "$BETA_HOST" "$slot" > "$conf.next"
  if [[ $slot == paused && -n $active ]]; then
    echo "# resume $active" >> "$conf.next"
  fi
  if [[ -f $conf ]]; then cp "$conf" "$conf.previous"; fi
  mv "$conf.next" "$conf"
  if reload; then
    for attempt in {1..10}; do
      sleep 1
      if check "$slot" "$revision"; then
        echo "Beta $slot $revision"
        return 0
      fi
    done
  fi
  echo 'Beta check failed, restoring the previous route' >&2
  if [[ -f $conf.previous ]]; then mv "$conf.previous" "$conf"; else mv "$conf" "$conf.failed"; fi
  reload
  return 1
}
active=''
if [[ -f $conf ]]; then
  active=$(sed -En 's/^ *set \$beta_frontend portlog-beta-(blue|green|paused);/\1/p' "$conf")
fi
resume=$active
if [[ $active == paused ]]; then
  resume=$(sed -En 's/^# resume (blue|green)$/\1/p' "$conf")
fi
next=blue
if [[ $resume == blue ]]; then next=green; fi
case "$action" in
  init)
    [[ -z $active ]] || { echo 'Already initialized'; exit 1; }
    activate acme
    prod run --rm --no-deps --entrypoint certbot certbot certonly \
      --webroot -w /var/www/certbot --cert-name "$BETA_HOST" -d "$BETA_HOST" \
      --non-interactive --agree-tos --email "${ACME_EMAIL:?}" --keep-until-expiring
    activate paused
    ;;
  release)
    [[ -n $active && ${2:-} =~ ^[0-9a-f]{40}$ ]] || { echo 'Initialize first and supply a full commit SHA'; exit 2; }
    docker network inspect "$BETA_NETWORK" >/dev/null
    prod exec -T nginx nginx -t
    git fetch --no-tags origin refs/heads/codex/enterprise-redesign:refs/remotes/origin/codex/enterprise-redesign
    sha=$(git rev-parse refs/remotes/origin/codex/enterprise-redesign)
    [[ $sha == "$2" ]] || { echo 'Branch tip differs from requested revision'; exit 1; }
    # Only tracked build inputs, no production environment or certificate files.
    git archive "$sha" package.json package-lock.json tsconfig.base.json \
      scripts/patch-minio-query-string.cjs packages/schemas frontend |
      docker build -f frontend/Dockerfile --build-arg VITE_API_URL=/api \
        --build-arg BETA_REVISION="$sha" --label "org.opencontainers.image.revision=$sha" \
        -t "portlog-beta:$next" -
    beta "$next" up -d --wait --wait-timeout 60
    activate "$next" "$sha"
    ;;
  rollback)
    if [[ $active == paused ]]; then next=$resume; fi
    [[ $next == blue || $next == green ]] && [[ -n $active ]] || exit 2
    id=$(beta "$next" ps -q beta)
    [[ -n $id ]] || { echo 'No prior running beta release'; exit 1; }
    sha=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$id")
    [[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 1
    activate "$next" "$sha"
    ;;
  pause)
    [[ $active == blue || $active == green ]] || exit 2
    activate paused
    ;;
  *) echo 'Usage: manage.sh init | release SHA | rollback | pause' >&2; exit 2 ;;
esac
