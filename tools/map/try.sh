#!/usr/bin/env bash
# Cuts the made-up corner of try.py and looks that every kind arrives. Uploads nothing.
#   tools/map/try.sh        needs planetiler.jar (planetiler.sh) and water/ here, java 21, osmium-tool; pip: osmium (and woods-needs.txt, which it installs)
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
python3 "$tools/try.py" write try.osm
python3 "$tools/seawalls.py" try.osm try-seawalls.txt
pip install -q -r "$tools/woods-needs.txt"
python3 "$tools/try.py" woods water/water_polygons.prj    # try-woodfill.shp, try-woodtypes.shp, try-kerblines.shp and try-kerbareas.shp, written as in a real cut
osmium cat try.osm -o try.osm.pbf --overwrite        # planetiler reads PBF only
java -Dtiecuo.seawalls=try-seawalls.txt -Dtiecuo.woodfill=try-woodfill.shp -Dtiecuo.woodtypes=try-woodtypes.shp -Dtiecuo.kerblines=try-kerblines.shp -Dtiecuo.kerbareas=try-kerbareas.shp -cp planetiler.jar com.onthegomap.planetiler.examples.StreetsProfile --osm_path=try.osm.pbf --water_path=water/water_polygons.shp \
  --bounds=121.0,25.0,121.01,25.01 --minzoom=9 --maxzoom=16 --output=try.mbtiles --force
python3 "$tools/try.py" read try.mbtiles
rm -rf data try.*
rm try-seawalls.txt try-wood* try-kerb*
