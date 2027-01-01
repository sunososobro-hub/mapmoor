#!/usr/bin/env bash
# Temporary (#141): the rules on the real data, nothing is stored. Goes before the merge
set -euxo pipefail
tools=$(cd "$(dirname "$0")" && pwd); cd "$(mktemp -d)"
pip install -q --break-system-packages -r "$tools/woods-needs.txt"
python3 "$tools/foresttypes.py" download forest & loading=$!
sudo apt-get update -qq && sudo apt-get install -qq -y osmium-tool >/dev/null
curl -fsSL --retry 3 -O https://download.geofabrik.de/asia/taiwan-latest.osm.pbf; curl -fsSL -O https://download.geofabrik.de/asia/taiwan.poly
wait $loading; echo x > some.prj
python3 "$tools/foresttypes.py" taiwan-latest.osm.pbf taiwan.poly forest some.prj woodtypes.shp
ls -la woodtypes.*; gzip -k woodtypes.shp; ls -la woodtypes.shp.gz
