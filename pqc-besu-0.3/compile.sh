#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work/classes
cd work
python3 ../patch.py
compile(){
 "$JAVA_HOME/bin/java" -jar "$ECJ" -25 -nowarn -proc:none -cp "$(printf "%s:" "$BESU"/lib/*.jar)" -d classes ../*.java *.java
}
python3 -c 'import secrets; print("package org.hyperledger.besu.ethereum.core.encoding; class Registry {static final String NET=\""+secrets.token_hex(32)+"\"; static final String[] ROWS={};}")' > Registry.java
compile
javaRun(){
 "$JAVA_HOME/bin/java" -Xmx512m --enable-native-access=ALL-UNNAMED -cp "classes:$BESU/lib/*" org.hyperledger.besu.ethereum.core.encoding.Trials "$@"
}
javaRun generate
compile
javaRun check
sed 's|^CLASSPATH=|CLASSPATH="${OVERLAY:?}":|' "$BESU/bin/besu" > "$BESU/bin/besu-lab"
chmod +x "$BESU/bin/besu-lab"
