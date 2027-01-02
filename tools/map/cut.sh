#!/usr/bin/env bash
# Cuts one area into map.pmtiles in the folder it is run in. The steps of map.yml and map-japan.yml in tin-apocalypse. Uploads nothing.
#   tools/map/cut.sh taiwan|japan       needs planetiler.jar here (planetiler.sh), java 21, osmium-tool, jq; pip: duckdb osmium shapely
# Downloads that are here already are used as they are: water/, cover/, forest/, kerbpaint/, the .osm.pbf of Geofabrik with its .md5, taiwan.poly
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
get() { [ -e "${1##*/}" ] || curl -fsSL --retry 6 --retry-delay 15 --retry-all-errors -O "$1"; }
age() { osmium fileinfo -g header.option.osmosis_replication_timestamp "$1"; }

case "$1" in
  taiwan) config=$tools/area.json from=https://download.geofabrik.de/asia/taiwan-latest.osm.pbf ;;
  japan) config=$tools/japan.json from=https://download.geofabrik.de/asia/japan/chubu-latest.osm.pbf ;;
  *) echo "no such area: $1" >&2; exit 2 ;;
esac
bounds=$(jq -r .bounds "$config")

if [ ! -e water ]; then                          # outlines of the coast
  curl -fsSL --retry 3 -o water.zip https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip
  unzip -q -j water.zip -d water && rm water.zip
fi
get "$from"; get "$from.md5"
osm=${from##*/}
md5sum -c "$osm.md5"

footprints=$tools/footprints.py
if [ "$1" = taiwan ]; then
  get https://download.geofabrik.de/asia/taiwan.poly
  poly=taiwan.poly
else
  time=$(age "$osm")
  osmium extract -b "$bounds" -s smart "$osm" --output-header="osmosis_replication_timestamp=$time" -o area.osm.pbf --overwrite
  osm=area.osm.pbf poly=area.poly
  IFS=, read -r w s e n <<<"$bounds"
  printf 'area\n1\n %s %s\n %s %s\n %s %s\n %s %s\n %s %s\nEND\nEND\n' $w $s $e $s $e $n $w $n $w $s > area.poly
  # without its floor of a million buildings (it runs as it is loaded, so a changed copy)
  sed 's/= 12, 1_000_000 /= 12, 0 /' "$tools/footprints.py" > footprints-japan.py
  grep -q '= 12, 0 ' footprints-japan.py
  footprints=footprints-japan.py
fi

# buildings OpenStreetMap does not have
osmium tags-filter "$osm" wr/building wr/building:part -o drawn.osm.pbf --overwrite
osmium export drawn.osm.pbf --geometry-types=polygon -f geojsonseq -o drawn.geojsonseq --overwrite
python3 "$footprints" "$osm" "$poly" drawn.geojsonseq extra.osm.pbf
# the merged file has to say how old the data is: check.mjs and the map ask for it
time=$(age "$osm")
osmium merge "$osm" extra.osm.pbf --output-header="osmosis_replication_timestamp=$time" -o merged.osm.pbf --overwrite
rm drawn.* extra.osm.pbf

walls=()
if [ "$1" = taiwan ]; then                       # which walls face the sea
  osmium tags-filter "$osm" w/natural=coastline w/waterway=river w/man_made=dyke,embankment,groyne w/barrier=retaining_wall -o shore.osm.pbf --overwrite
  python3 "$tools/seawalls.py" shore.osm.pbf seawalls.txt
  test -s seawalls.txt
  rm shore.osm.pbf
  walls=(-Dtiecuo.seawalls=seawalls.txt)
fi

woods=()
if [ "$1" = taiwan ]; then                       # woods OpenStreetMap does not have
  pip install -q -r "$tools/woods-needs.txt"
  mkdir -p cover
  for tile in N21E117 N21E120 N24E117 N24E120; do (cd cover && get "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${tile}_Map.tif"); done
  sha256sum cover/*.tif
  python3 "$tools/woods.py" merged.osm.pbf taiwan.poly cover water/water_polygons.prj woodfill.shp
  python3 "$tools/foresttypes.py" download forest       # what kind of wood it is
  python3 "$tools/foresttypes.py" merged.osm.pbf taiwan.poly forest water/water_polygons.prj woodtypes.shp
  rm -rf forest
  python3 "$tools/kerbpaint.py" download kerbpaint      # the lines cities painted along their roads
  python3 "$tools/kerbpaint.py" "$osm" kerbpaint water/water_polygons.prj kerblines.shp kerbareas.shp
  rm -rf kerbpaint
  woods=(-Dtiecuo.woodfill=woodfill.shp -Dtiecuo.woodtypes=woodtypes.shp -Dtiecuo.kerblines=kerblines.shp -Dtiecuo.kerbareas=kerbareas.shp)
fi

java -Xmx5g "${walls[@]}" "${woods[@]}" -cp planetiler.jar com.onthegomap.planetiler.examples.StreetsProfile \
  --osm_path=merged.osm.pbf --water_path=water/water_polygons.shp \
  --bounds="$bounds" --minzoom=9 --maxzoom=16 --output=map.mbtiles --force

# not written by planetiler itself: its tile numbers overflow at zoom 16 and every tile ends up in the wrong place
curl -fsSL --retry 3 -o pmtiles.tgz https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles_1.31.2_Linux_x86_64.tar.gz
echo "3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f  pmtiles.tgz" | sha256sum -c
tar xzf pmtiles.tgz pmtiles && ./pmtiles convert map.mbtiles map.pmtiles
