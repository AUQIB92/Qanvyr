#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
here=$PWD
src=$here/../toolchain/source
jdk=$here/../toolchain/jdk25/Contents/Home/bin
cpbase="$here/../toolchain/besu/lib/*"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
for file in "$src"/consensus/qbft-core/src/{main,test}/java/org/hyperledger/besu/consensus/qbft/core/validation/CommitValidator*.java; do
  rel=${file#"$src"/}
  mkdir -p "$(dirname "$rel")"
  cp "$file" "$rel"
done
git apply --check "$here/qbft-seal.patch"
git apply "$here/qbft-seal.patch"
"$jdk/javac" -cp "$cpbase" -d probe "$src/crypto/services/src/test-support/java/org/hyperledger/besu/cryptoservices/NodeKeyUtils.java" "$here/Compare.java"
"$jdk/javac" -cp "$cpbase" -d candidate $(find consensus -name CommitValidator.java)
for kind in stock candidate; do
  "$jdk/java" -cp "$kind:probe:$cpbase" org.hyperledger.besu.consensus.qbft.core.validation.Compare > "$kind.log"
  grep -Eo 'CASE [0-9]+ (true|false)' "$kind.log" > "$kind.txt"
  test "$(wc -l < "$kind.txt")" -eq 64
done
diff -u stock.txt candidate.txt
echo "64/64 decisions agree with stock and expected outcomes."
"$jdk/javac" -cp "candidate:probe:$cpbase" -d probe "$here/VerifyBoundary.java"
"$jdk/java" -cp "candidate:probe:$cpbase" org.hyperledger.besu.consensus.qbft.core.validation.VerifyBoundary
