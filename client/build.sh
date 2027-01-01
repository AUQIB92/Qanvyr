#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export JAVA_HOME="${JAVA_HOME:?Set JAVA_HOME to JDK 25}"
export PATH="$JAVA_HOME/bin:$PATH"
java -version 2>&1 | grep -E 'version "25[."]' || { echo 'Expected JDK 25'; exit 1; }
sha=fd5c6b04693880e79d4331ec2adc9e338b3d41fb
if [[ ! -e upstream ]]; then
  git clone --depth 1 --branch 26.12.1 https://github.com/besu-eth/besu.git upstream
fi
cd upstream
test "$(git rev-parse HEAD)" = "$sha"
test "$(git rev-parse 'refs/tags/26.12.1^{commit}')" = "$sha"
test -z "$(git status --porcelain)"
./gradlew --no-daemon clean installDist
test -x build/install/besu/bin/besu
