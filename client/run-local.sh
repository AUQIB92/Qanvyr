#!/usr/bin/env bash
# Run from the user's ordinary Terminal, not inside an execution sandbox.
set -euo pipefail
cd "$(dirname "$0")"
if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -x "$PWD/toolchain/jdk25/Contents/Home/bin/java" ]]; then
    export JAVA_HOME="$PWD/toolchain/jdk25/Contents/Home"
  else
    echo 'Set JAVA_HOME to JDK 25.' >&2; exit 1
  fi
fi
export PATH="$JAVA_HOME/bin:$PATH"
node -e 'if(Number(process.versions.node.split(".")[0])<26)throw Error("Node 26 required")'
case "${1:-smoke}" in
  pq-init-cancun) PQ_LAB_FORK=cancun node lab.js --v4 --prepare --release-lab ;;
  pq-init) PQ_LAB_FORK=london node lab.js --v4 --prepare --release-lab ;;
  pq-start) node v4/start.js "${2:?Provide the prepared network directory}" ;;
  pq-build) node v4/profile.js ;;
  pq-bundle) node release/core-bundle.mjs "${2:?Provide a core release directory}" ;;
  pq-observe) node benchmarks/observe.mjs "${2:-100}" ;;
  pq-qualify) node benchmarks/qualify.mjs "${2:?Provide a core release directory}" "${@:3}" ;;
  pq-scale) node benchmarks/scale/run.mjs "${2:?Provide a core release directory}" "${@:3}" ;;
  pq-bench) node benchmarks/run.mjs "${2:?Provide a core release directory}" "${@:3}" ;;
  pq-zk-build) node v4/profile.js --zk ;;
  pq-scale-live)
    for mode in off adaptive; do
      PQ_RELAY="$mode" PQ_SCALE_TEST=1 PQ_TX_PROVIDER=SUN PQ_TX_KEY_CACHE=128 REPLAY_HEIGHT=12 node lab.js --v4 --release-smoke
    done ;;
  pq-relay-live)
    for mode in off adaptive; do
      PQ_RELAY="$mode" PQ_RELAY_TEST=1 REPLAY_HEIGHT=12 node lab.js --v4 --release-smoke
    done ;;
  pq-smoke) REPLAY_HEIGHT=12 node lab.js --v4 --release-smoke ;;
  pq-full) REPLAY_HEIGHT=10000 node lab.js --v4 --release-lab ;;
  pq-source) REPLAY_HEIGHT=10000 node lab.js --v4 ;;
  check) npm run preflight ;;
  offline) npm test; npm run v3:offline:local ;;
  offline-full) npm test; npm run v3:offline:full:local ;;
  smoke) npm run preflight; npm run v3:offline:local; npm run v3:smoke ;;
  full-local) npm run preflight; npm run v3:offline:local; REPLAY_HEIGHT=10000 npm run v3:full:local ;;
  full-source) npm run preflight; bash build.sh; npm run v3:offline; REPLAY_HEIGHT=10000 npm run g1:v3 ;;
  *) echo 'Usage: bash run-local.sh pq-init|pq-init-cancun|pq-start|pq-build|pq-bundle|pq-observe|pq-qualify|pq-scale|pq-scale-live|pq-bench|pq-zk-build|pq-relay-live|pq-smoke|pq-full|pq-source|check|offline|offline-full|smoke|full-local|full-source' >&2; exit 2 ;;
esac
