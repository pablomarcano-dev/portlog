#!/usr/bin/env bash
# Exercise control flow without SSH, ACME, the server checkout or a Docker daemon.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/deploy/beta"
cp deploy/beta/{render.sh,*.template} "$tmp/deploy/beta/"
mkdir -p "$tmp/nginx/conf.d"
cp nginx/conf.d/portlog.conf "$tmp/nginx/conf.d/"
sed -e 's@/run/lock/portlog-beta.lock@beta.lock@' -e 's@source /etc/portlog-beta.env@BETA_HOST=beta.example.com; BETA_NETWORK=test; ACME_EMAIL=testemail@' deploy/beta/manage.sh > "$tmp/deploy/beta/manage.sh"
cd "$tmp"
chmod +x deploy/beta/manage.sh
export SHA=0123456789012345678901234567890123456789
cat > stubs <<'STUB'
flock(){ :; }
sleep(){ :; }
git(){ if [[ $1 == rev-parse ]]; then echo "$SHA"; fi; }
docker(){
 case "$*" in
  *" ps -q beta") echo fixture ;;
  inspect*) echo "$SHA" ;;
  build*) cat >/dev/null ;;
 esac
}
curl(){
 case "$*" in
  *beta-revision.txt*) echo "$SHA";;
  */login*) echo 'id="root"';;
  */ready*) if [[ -n ${FAIL:-} ]]; then echo 'bad'; else echo '"ok"'; fi;;
  *) echo 503;;
 esac
}
STUB
export BASH_ENV="$tmp/stubs"
m=deploy/beta/manage.sh
conf=nginx/conf.d/zz-portlog-beta.conf
"$m" init
"$m" release "$SHA"
grep -q portlog-beta-blue "$conf"
if FAIL=yes "$m" release "$SHA"; then exit 1; fi
grep -q portlog-beta-blue "$conf"
SSH_ORIGINAL_COMMAND="beta $SHA" "$m" ssh
grep -q portlog-beta-green "$conf"
"$m" pause
"$m" rollback
grep -q portlog-beta-green "$conf"
"$m" rollback
grep -q portlog-beta-blue "$conf"
if SSH_ORIGINAL_COMMAND="beta $SHA; echo hi" "$m" ssh; then exit 1; fi
echo 'Deployment state transitions and forced command validation passed'
