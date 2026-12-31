#!/usr/bin/env bash
# Builds planetiler with our additions (profile.py) into planetiler.jar here. As the step "Build planetiler" of map.yml in tin-apocalypse.
#   tools/map/planetiler.sh        needs java 21, maven, git, python3
set -euo pipefail
PLANETILER=c7251a69b0f7ed4001013dc1febd9da356f31313      # StrandedKitty/planetiler, the one with StreetsProfile
tools=$(cd "$(dirname "$0")" && pwd)
out=$PWD
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
git init -q "$source" && cd "$source"
git fetch -q --depth 1 https://github.com/StrandedKitty/planetiler "$PLANETILER" && git checkout -q FETCH_HEAD
git submodule update --init --depth 1
python3 "$tools/profile.py" planetiler-examples/src/main/java/com/onthegomap/planetiler/examples/StreetsProfile.java
# it asks for a test version of jts that is gone from the servers; 1.20.0 is what became of it
sed -i 's/1\.20\.0-SNAPSHOT/1.20.0/' $(git ls-files '*pom.xml')
mvn -B -q -DskipTests -pl planetiler-dist -am package
cp planetiler-dist/target/*-with-deps.jar "$out/planetiler.jar"
