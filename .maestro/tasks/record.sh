#!/bin/bash
# Records each task flow from a fresh install: resets, signs in when the flow needs it,
# then screen-records only the task's own steps and prints its result, taps and duration.
#   .maestro/tasks/record.sh <out dir> [Flow ...]   (default: every flow here)
# Run account flows on a test account with no hosted lobby.
# AGENT_DEVICE (default agent-device) picks the driver, e.g. agent-device-mini.
# METRO_URL overrides the URL-encoded Metro address _Fresh.yaml loads.
set -u
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd); shift
ad=${AGENT_DEVICE:-agent-device}
env_args=()
[ -n "${METRO_URL:-}" ] && env_args=(-e "METRO_URL=$METRO_URL")
flows=("$@")
# signed-in flows go last: a lobby the account hosts outlives the reset and blocks New game
[ ${#flows[@]} -eq 0 ] && flows=($(cd "$here" && { grep -L "^# needs: a signed-in account" [A-Z]*.yaml; grep -l "^# needs: a signed-in account" [A-Z]*.yaml; } | sed 's/\.yaml$//'))

cd "$out"
for f in "${flows[@]}"; do
  "$ad" replay "$here/_Fresh.yaml" --maestro --timeout 120000 ${env_args[@]+"${env_args[@]}"} >/dev/null 2>&1 || { echo "$f: reset failed"; continue; }
  if grep -q "^# needs: a signed-in account" "$here/$f.yaml"; then
    link=$(cd "$repo" && pnpm -s dev:signin 2>/dev/null | grep ticket=)
    "$ad" open com.sowinghope.count.dev "$link" >/dev/null 2>&1 || { echo "$f: sign-in failed"; continue; }
    sleep 5
    # the reset keeps the keychain, so an account signed in earlier refuses the link
    "$ad" press 'text="Go to Play"' >/dev/null 2>&1
  fi
  steps="$here/.record-$f.yaml"
  sed '/runFlow: _Fresh.yaml/d' "$here/$f.yaml" > "$steps"
  "$ad" record start "$f.mp4" >/dev/null 2>&1
  start=$(date +%s)
  result=$("$ad" replay "$steps" --maestro --timeout 90000 2>&1)
  rc=$?
  rm -f "$steps"
  sleep 2
  "$ad" screenshot --out "$out/$f.png" >/dev/null 2>&1
  "$ad" record stop >/dev/null 2>&1
  rm -f recording-*.json
  taps=$(awk '/^- repeat:/{r=1;next} r&&/times:/{t=$2;next} /^- /{r=0} /^ *- tapOn:/{n+=r?t:1} END{print n+0}' "$here/$f.yaml")
  echo "$f: rc=$rc taps=$taps $(( $(date +%s) - start ))s $(echo "$result" | grep -oE 'Replayed [0-9]+ steps|Error.{0,160}' | head -1)"
done
