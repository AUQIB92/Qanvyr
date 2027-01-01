#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${JAVA_HOME:?Set JAVA_HOME to a Java 25 installation}"
export JAVA_HOME
export BESU="$PWD/deps/dist" SRC="$PWD/deps/besu-26.12.1" ECJ="$PWD/deps/compiler.jar" OVERLAY="$PWD/work/classes"
mkdir -p deps
cd deps
fetch(){
 if [[ ! -f "$1" ]]; then curl --fail --location "$2" -o "$1.part"; mv "$1.part" "$1"; fi
 echo "$3  $1" | sha256sum -c -
}
fetch bin.tar.gz https://github.com/besu-eth/besu/releases/download/26.12.1/besu-26.12.1.tar.gz 4783f63c72b534f89494267513b7e1d25d4c4ab6499a02c9c92e6c2a110b6df2
fetch src.tar.gz https://codeload.github.com/besu-eth/besu/tar.gz/refs/tags/26.12.1 b9aba7f3205708282a1f0231a55b3054ceeb89da99ff39c0b881cf8806bc3d3f
fetch compiler.jar https://repo.maven.apache.org/maven2/org/eclipse/jdt/ecj/3.44.0/ecj-3.44.0.jar 14c46ddc2e511c46c998da728f6a80f13a689c920f3832402f7ad150f6a6188d
mkdir -p dist
tar xf bin.tar.gz -C dist --strip-components=1
tar xf src.tar.gz
cd ..
unset PYTHONOPTIMIZE
bash compile.sh
python3 -u network.py
