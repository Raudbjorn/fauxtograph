#!/usr/bin/env bash
# Starts Fauxtograph with its splash banner.
#
#   ./run.sh             Build if needed and start Fauxtograph
#   ./run.sh --office    Also start Collabora Online (Docker) for live browser editing
#   ./run.sh --stop      Stop the Collabora Online container
#   ./run.sh --splash    Preview the startup splash banner and exit
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

office=false
action=start

for arg in "$@"; do
  case "$arg" in
    --office) office=true ;;
    --stop) action=stop ;;
    --splash) action=splash ;;
    -h | --help)
      sed -n '2,7s/^# \{0,1\}//p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      sed -n '2,7s/^# \{0,1\}//p' "$0" >&2
      exit 2
      ;;
  esac
done

fancy=false
green='' slate='' bold='' off=''
if [[ -t 1 && -z ${NO_COLOR:-} && ${TERM:-dumb} != dumb ]]; then
  fancy=true
  green=$'\e[38;2;58;168;115m'
  slate=$'\e[38;2;138;153;171m'
  bold=$'\e[1m'
  off=$'\e[0m'
fi

show_splash() {
  if [[ "$fancy" == true && -f assets/logo.ans ]] && (($(tput cols 2>/dev/null || echo 80) >= 60)); then
    printf '\n'
    while IFS= read -r line; do
      printf '   %s\n' "$line"
      sleep 0.02
    done <assets/logo.ans
    printf '\n   %sFAUXTOGRAPH%s  %sDocument Studio & Simulated Signing Sandbox%s\n\n' "$bold$green" "$off" "$slate" "$off"
  else
    printf '\n   FAUXTOGRAPH — Document Studio & Simulated Signing Sandbox\n\n'
  fi
}

if [[ "$action" == "stop" ]]; then
  docker compose down
  exit 0
fi

if [[ "$action" == "splash" ]]; then
  show_splash
  exit 0
fi

if [[ ! -d node_modules ]]; then
  echo "Installing dependencies..."
  npm install
fi

if [[ ! -f server/dist/index.js || ! -f web/dist/index.html ]]; then
  echo "Building Fauxtograph..."
  npm run build
fi

if [[ "$office" == true ]]; then
  echo "Starting Collabora Online container..."
  docker compose up -d office
  for _ in $(seq 1 60); do
    if curl -sf -o /dev/null http://127.0.0.1:9980/hosting/discovery; then
      echo "Collabora Online is ready on http://127.0.0.1:9980"
      break
    fi
    sleep 1
  done
fi

exec node server/dist/index.js
