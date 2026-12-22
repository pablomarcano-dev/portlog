#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
host=${1:?beta hostname required}
slot=${2:?slot required}
[[ $host =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ && ${#host} -le 253 ]] || exit 2
pause=''
case "$slot" in
  blue|green) ;;
  paused) pause='return 503;' ;;
  acme)
    sed "s/@HOST@/$host/g" http.template
    echo "server { listen 443 ssl; server_name $host; ssl_reject_handshake on; }"
    exit 0
    ;;
  *) exit 2 ;;
esac
sed -e "s/@HOST@/$host/g" -e "s/@SLOT@/portlog-beta-$slot/g" -e "s/@PAUSE@/$pause/g" http.template https.template
