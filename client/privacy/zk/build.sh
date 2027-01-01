#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
mode="${1:-full}"
case "$mode" in
  full|check|proof|fixture) ;;
  *) echo "Expected full, check, proof or fixture" >&2; exit 2 ;;
esac
for name in RISC0_DEV_MODE RISC0_SKIP_BUILD RISC0_SKIP_BUILD_KERNELS; do
  if printenv "$name" >/dev/null; then
    echo "Unset $name before building a candidate" >&2; exit 2
  fi
done
export RISC0_BUILD_LOCKED=1
manifest=privacy/zk/Cargo.toml
guest=privacy/zk/guest/Cargo.toml
for project in privacy/zk privacy/zk/guest; do
  test -s "$project/Cargo.lock" || { echo "Missing reviewed $project/Cargo.lock" >&2; exit 1; }
done
mkdir -p runs
work="$(mktemp -d "$PWD/runs/zk-candidate-XXXXXX")"
echo "Candidate directory $work"
hashfile(){ shasum -a 256 "$1" | cut -d ' ' -f1; }
if [[ "$mode" == full || "$mode" == proof ]]; then
  if [[ "$(uname -s)" == Darwin ]] && ! xcrun -f metal >/dev/null; then
    echo "The macOS prover needs the Metal compiler. Use check for validator-only checks or proof on a compatible build host." >&2
    exit 1
  fi
  if ! command -v rzup >/dev/null && [[ ! -d "$HOME/.risc0/toolchains" ]]; then
    echo "Missing RISC Zero Rust guest toolchain. Use check for validator-only checks." >&2
    exit 1
  fi
fi
cargo test --locked --manifest-path "$guest" --target-dir "$work/guest-tests"
cargo test --locked --release --manifest-path "$manifest" --target-dir "$work/validator"
cargo build --locked --release --manifest-path "$manifest" --target-dir "$work/validator"
export PQ_ZK_VERIFIER="$work/validator/release/pq-receipt"
PQ_ZK_SHA256="$(hashfile "$PQ_ZK_VERIFIER")"
export PQ_ZK_SHA256
shasum -a 256 "$PQ_ZK_VERIFIER" privacy/zk/{,guest/}Cargo.lock
if [[ "$mode" != proof ]]; then
  npm test
  export JAVA_HOME="${JAVA_HOME:-$PWD/toolchain/jdk25/Contents/Home}"
  node privacy/zk/replay.mjs check "$work"
fi
if [[ "$mode" == check ]]; then
  echo "Validator rejection and host checks complete. No proof or release created."
  exit 0
fi
if [[ "$mode" == fixture ]]; then
  : "${PQ_ZK_FIXTURE:?Set the path of the public test proof}"
  : "${PQ_ZK_FIXTURE_SHA256:?Set its independently approved SHA-256}"
  : "${PQ_ZK_IMAGE:?Set the independently approved guest image ID}"
  test "$(hashfile "$PQ_ZK_FIXTURE")" = "$PQ_ZK_FIXTURE_SHA256" || { echo "Fixture digest mismatch" >&2; exit 1; }
else
  cargo build --locked --release --manifest-path privacy/zk/image/Cargo.toml --target-dir "$work/image"
  export PQ_ZK_ELF="$work/guest.elf"
  PQ_ZK_IMAGE="$("$work/image/release/pq-image" "$PQ_ZK_ELF")"
  PQ_ZK_ELF_SHA256="$(hashfile "$PQ_ZK_ELF")"
  export PQ_ZK_ELF_SHA256 PQ_ZK_IMAGE
  cargo build --locked --release --manifest-path privacy/zk/prover/Cargo.toml --target-dir "$work/prover"
  export PQ_ZK_PROVER="$work/prover/release/pq-prover"
  export PQ_ZK_FIXTURE="$work/proof.bin"
  PQ_ZK_PROVER_SHA256="$(hashfile "$PQ_ZK_PROVER")"
  export PQ_ZK_PROVER_SHA256
  shasum -a 256 "$PQ_ZK_PROVER"
  node privacy/zk/preflight.mjs generate "$PQ_ZK_FIXTURE"
fi
if [[ "$mode" != proof ]]; then
  bash run-local.sh pq-zk-build
fi
