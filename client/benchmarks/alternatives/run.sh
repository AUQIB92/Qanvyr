#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export JAVA_HOME="${JAVA_HOME:-$PWD/toolchain/jdk25/Contents/Home}"
mkdir -p runs
work=$(mktemp -d "$PWD/runs/suites-XXXXXX")
echo "$work"
cp="$work:toolchain/besu/lib/*"
"$JAVA_HOME/bin/javac" -proc:none -cp "$cp" -d "$work" benchmarks/alternatives/Suites.java
echo 'run,provider,version,algorithm,n,spki,minSignature,medianSignature,maxSignature,signUs,signP95us,verifyUs,verifyP95us' > "$work/suites.csv"
for round in 0 1 2; do
  "$JAVA_HOME/bin/java" -Xms512m -Xmx512m -cp "$cp" Suites "$round" | tee -a "$work/suites.csv"
done
