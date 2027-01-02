"""Adds what our map needs to StreetsProfile.java before planetiler is built (run by .github/workflows/map.yml):
  traffic lights (#212)  layer point, type trafficSignals, zoom 16
  supplies (#80)         layer supply, one point per shop, hospital, ... (the centre of an area), zoom 14
  harbours (#655)        layer harbour, areas: harbourBasin is the water the boats lie in, harbourLand a port, quay or breakwater (harbourType says which, with its surface tag), zoom 16
  shop buildings (#243)  layer shops, one point per shop, eatery, bank, station, ..., zoom 14
  sea barriers (#1081)   layer seaBarrier, zoom 16: seaBreakwater (lines), seaGroyne (lines and areas), seaWall (lines). Ways of seaGroyne and seaWall only when listed in the file of -Dtiecuo.seawalls (seawalls.py)
  bridges (#686)          layer bridge, zoom 16: every way of a road or railway with bridge=*, its OSM layer, width and bridge:structure (tin-apocalypse#1160)
  missing woods (#121)   layer woodFill, zoom 16: areas of type woodFill from the shapefile of -Dtiecuo.woodfill (woods.py), which are not in OpenStreetMap
  kinds of wood (#141)   layer woodType, zoom 16: areas of type woodType from the shapefile of -Dtiecuo.woodtypes (foresttypes.py); leafType is a name of src/forestTypes.ts
  painted lines (#175)   layer kerbPaint, zoom 16: lines redLine and yellowLine and areas paintArea from the shapefiles of -Dtiecuo.kerblines and -Dtiecuo.kerbareas (kerbpaint.py)
  more tags (#155)       all with the values of OpenStreetMap, left out where it says nothing:
                         ref, name and sidewalk, sidewalk:both, :left, :right of the lines of layer highways
                         layer lodging, one point per hotel, guest house, ..., zoom 14
                         zoom 16: layers landUse, park (areas), worship (areas and points), crossing, gate (points) and retainingWall
                         (lines, without those of seaBarrier). Layers of their own: a game that does not know them passes over them
  python3 tools/map/profile.py <path of StreetsProfile.java>"""
import sys

SIGNALS = '''    if (sourceFeature.hasTag("highway", "traffic_signals")) {
      var feature = features.point("point")
        .setAttr("type", "trafficSignals");

      setCommonFeatureParams(feature, sourceFeature);
      return;
    }

    if (sourceFeature.hasTag("highway", "bus_stop")) {'''

# as they are in OpenStreetMap: sidewalkSide only knows a yes, and a road where somebody saw that there is none looked like one nobody looked at
ROAD_TAGS = '''        .setAttr("ref", sourceFeature.getTag("ref"))
        .setAttr("name", sourceFeature.getTag("name"))
        .setAttr("sidewalk", sourceFeature.getTag("sidewalk"))
        .setAttr("sidewalk:both", sourceFeature.getTag("sidewalk:both"))
        .setAttr("sidewalk:left", sourceFeature.getTag("sidewalk:left"))
        .setAttr("sidewalk:right", sourceFeature.getTag("sidewalk:right"))
        .setAttr("oneway", StreetsUtils.isRoadwayOneway(sourceFeature))'''

CALL = '''    if (WOOD_FILL.equals(sourceFeature.getSource())) {
      processWoodFill(sourceFeature, features);
      return;
    }

    if (WOOD_TYPE.equals(sourceFeature.getSource())) {
      processWoodType(sourceFeature, features);
      return;
    }

    if (KERB_LINES.equals(sourceFeature.getSource()) || KERB_AREAS.equals(sourceFeature.getSource())) {
      processKerbPaint(sourceFeature, features);
      return;
    }

    processSupply(sourceFeature, features);
    processShops(sourceFeature, features);
    processLodging(sourceFeature, features);
    processHarbour(sourceFeature, features);
    processSeaBarrier(sourceFeature, features);
    processBridge(sourceFeature, features);

    if (StreetsUtils.isUnderground(sourceFeature)) {
      return;
    }

    processLandUse(sourceFeature, features);
    processPark(sourceFeature, features);
    processWorship(sourceFeature, features);
    processCrossing(sourceFeature, features);
    processGate(sourceFeature, features);
    processRetainingWall(sourceFeature, features);
'''

# the same places the game asked Overpass for; the names tell the two big chains apart
SUPPLY = '''  private static void processSupply(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !(
      sourceFeature.hasTag("amenity", "hospital", "clinic", "police", "school", "pharmacy", "drinking_water", "marketplace") ||
      (sourceFeature.hasTag("amenity", "fast_food") &&
        String.valueOf(sourceFeature.getTag("cuisine")).contains("breakfast")) ||
      sourceFeature.hasTag("shop", "convenience", "supermarket", "hardware", "doityourself", "grocery", "general") ||
      sourceFeature.hasTag("landuse", "military") ||
      sourceFeature.hasTag("natural", "spring") ||
      sourceFeature.hasTag("man_made", "water_well"))) {
      return;
    }

    var feature = features.centroid("supply");

    for (var key : new String[]{"amenity", "cuisine", "shop", "landuse", "natural", "man_made", "name", "name:en", "brand", "brand:en", "operator"}) {
      feature.setAttr(key, sourceFeature.getTag(key));
    }

    setCommonFeatureParams(feature, sourceFeature);
    feature.setZoomRange(14, 14).setBufferPixels(0);
  }

  private static void processShops(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !(
      sourceFeature.hasTag("amenity", "cafe", "fast_food", "restaurant", "food_court", "fuel", "post_office", "bank", "fire_station") ||
      sourceFeature.hasTag("railway", "station", "halt", "subway_entrance") ||
      sourceFeature.hasTag("shop"))) {
      return;
    }

    var feature = features.centroid("shops");

    for (var key : new String[]{"amenity", "cuisine", "shop", "railway", "station", "name", "name:en", "brand", "brand:en", "operator"}) {
      feature.setAttr(key, sourceFeature.getTag(key));
    }

    setCommonFeatureParams(feature, sourceFeature);
    feature.setZoomRange(14, 14).setBufferPixels(0);
  }

  // Not in shops: what the game counts there would be another number
  private static void processLodging(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) ||
      !sourceFeature.hasTag("tourism", "hotel", "guest_house", "hostel", "apartment")) {
      return;
    }

    var feature = features.centroid("lodging")
      .setAttr("type", "lodging");

    for (var key : new String[]{"tourism", "name", "name:en", "brand", "brand:en", "operator"}) {
      feature.setAttr(key, sourceFeature.getTag(key));
    }

    setCommonFeatureParams(feature, sourceFeature);
    feature.setZoomRange(14, 14).setBufferPixels(0);
  }

  private static void processLandUse(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.canBePolygon() ||
      !sourceFeature.hasTag("landuse", "residential", "commercial", "retail", "industrial")) {
      return;
    }

    var feature = features.polygon("landUse")
      .setAttr("type", "landUse")
      .setAttr("landuse", sourceFeature.getTag("landuse"));

    setCommonFeatureParams(feature, sourceFeature);
    // what kind of place it is, no outline to build along: corners to about 4 m, and no lot under some 20 x 20 m. A pixel is 2.2 m here
    feature.setPixelToleranceAtAllZooms(2).setMinPixelSizeAtMaxZoom(10);
  }

  private static void processPark(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.canBePolygon() || !sourceFeature.hasTag("leisure", "park")) {
      return;
    }

    var feature = features.polygon("park")
      .setAttr("type", "park");

    setCommonFeatureParams(feature, sourceFeature);
    feature.setPixelToleranceAtAllZooms(1);      // about 2 m
  }

  // Many a temple is only a point, on a building or in front of it
  private static void processWorship(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.hasTag("amenity", "place_of_worship") ||
      !(sourceFeature.isPoint() || sourceFeature.canBePolygon())) {
      return;
    }

    var feature = (sourceFeature.isPoint() ? features.point("worship") : features.polygon("worship"))
      .setAttr("type", "placeOfWorship")
      .setAttr("religion", sourceFeature.getTag("religion"))
      .setAttr("name", sourceFeature.getTag("name"));      // what it is when nobody gave its religion (#173)

    setCommonFeatureParams(feature, sourceFeature);
  }

  private static void processCrossing(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.isPoint() || !sourceFeature.hasTag("highway", "crossing")) {
      return;
    }

    var feature = features.point("crossing")
      .setAttr("type", "crossing")
      .setAttr("crossing", sourceFeature.getTag("crossing"))
      .setAttr("crossing:markings", sourceFeature.getTag("crossing:markings"));

    setCommonFeatureParams(feature, sourceFeature);
  }

  private static void processGate(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.isPoint() ||
      !sourceFeature.hasTag("barrier", "gate", "lift_gate", "swing_gate", "sliding_gate", "entrance")) {
      return;
    }

    var feature = features.point("gate")
      .setAttr("type", "gate")
      .setAttr("barrier", sourceFeature.getTag("barrier"));

    setCommonFeatureParams(feature, sourceFeature);
  }

  // Those that are no sea wall. They hold up the land behind them: a type of their own, or they would be built as walls that stand free
  private static void processRetainingWall(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.canBeLine() || !sourceFeature.hasTag("barrier", "retaining_wall") ||
      sourceFeature.hasTag("man_made", "breakwater") || BY_THE_SEA.contains(sourceFeature.id())) {
      return;
    }

    var feature = features.line("retainingWall")
      .setAttr("type", "retainingWall")
      .setAttr("height", StreetsUtils.getHeight(sourceFeature));

    setCommonFeatureParams(feature, sourceFeature);
  }

  // The water itself is in layer water as before, but there it is one with ponds and the sea
  private static void processHarbour(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.canBePolygon()) {
      return;
    }

    boolean isPort = sourceFeature.hasTag("landuse", "harbour", "port") || sourceFeature.hasTag("industrial", "port");
    boolean isBasin = sourceFeature.hasTag("leisure", "marina") || sourceFeature.hasTag("water", "harbour") ||
      sourceFeature.hasTag("seamark:type", "harbour") || (isPort && StreetsUtils.isWater(sourceFeature));

    if (!isBasin && !isPort && !sourceFeature.hasTag("man_made", "breakwater", "quay")) {
      return;
    }

    var feature = features.polygon("harbour")
      .setAttr("type", isBasin ? "harbourBasin" : "harbourLand");

    // a breakwater inside a port is still a breakwater (#1018)
    if (!isBasin) {
      feature.setAttr("harbourType", sourceFeature.hasTag("man_made", "breakwater") ? "breakwater" :
        sourceFeature.hasTag("man_made", "quay") ? "quay" : "port");
      feature.setAttr("surface", sourceFeature.getTag("surface"));
    }

    setCommonFeatureParams(feature, sourceFeature);
    // 76 m: the quay of a basin on the next tile reaches over here
    feature.setBufferPixels(32);
  }

  // Roads and railways in the air. The road itself stays in its own layer: this one only says which ways are bridges
  // (by osmId), so a game that does not know it passes over it
  private static void processBridge(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature) || !sourceFeature.canBeLine() || !sourceFeature.hasTag("bridge") ||
      sourceFeature.hasTag("bridge", "no") || !(sourceFeature.hasTag("highway") || sourceFeature.hasTag("railway"))) {
      return;
    }

    var feature = features.line("bridge")
      .setAttr("type", "bridge")
      .setAttr("width", StreetsUtils.getWidth(sourceFeature))
      .setAttr("bridge:structure", sourceFeature.getTag("bridge:structure"));

    var layer = sourceFeature.getLong("layer");
    if (layer != 0) {
      feature.setAttr("layer", layer);
    }

    setCommonFeatureParams(feature, sourceFeature);
    // a footbridge over a ditch is a few metres long: kept all the same
    feature.setZoomRange(16, 16).setMinPixelSize(0).setBufferPixels(32);
  }

  private static final java.util.Set<Long> BY_THE_SEA = readByTheSea();

  private static java.util.Set<Long> readByTheSea() {
    var path = System.getProperty("tiecuo.seawalls");
    if (path == null) {
      return java.util.Set.of();
    }
    try (var lines = java.nio.file.Files.lines(Path.of(path))) {
      return lines.map(Long::parseLong).collect(java.util.stream.Collectors.toSet());
    } catch (java.io.IOException e) {
      throw new java.io.UncheckedIOException(e);
    }
  }

  // Walls against the sea, mostly drawn as lines. A layer and types of their own: a game that does not know them passes over them
  private static void processSeaBarrier(SourceFeature sourceFeature, FeatureCollector features) {
    if (!(sourceFeature instanceof OsmSourceFeature osmFeature)) {
      return;
    }

    boolean isArea = sourceFeature.canBePolygon();
    boolean isWay = osmFeature.originalElement() instanceof OsmElement.Way;
    String type;

    if (sourceFeature.hasTag("man_made", "breakwater")) {
      if (isArea) {
        return;   // in layer harbour already: not twice
      }
      type = "seaBreakwater";
    } else if (sourceFeature.hasTag("man_made", "groyne")) {
      if (isWay && !BY_THE_SEA.contains(sourceFeature.id())) {
        return;   // of a river
      }
      type = "seaGroyne";
    } else if (isWay && BY_THE_SEA.contains(sourceFeature.id())) {
      type = "seaWall";
      isArea = false;
    } else {
      return;
    }

    if (!isArea && !sourceFeature.canBeLine()) {
      return;
    }

    var feature = (isArea ? features.polygon("seaBarrier") : features.line("seaBarrier"))
      .setAttr("type", type)
      .setAttr("width", StreetsUtils.getWidth(sourceFeature))
      .setAttr("surface", sourceFeature.getTag("surface"))
      .setAttr("material", sourceFeature.getTag("material"));

    setCommonFeatureParams(feature, sourceFeature);
    // 76 m, as the harbour: what stands along it reaches over to the next tile
    feature.setBufferPixels(32);
  }

  // Woods that are not in OpenStreetMap, from a file of their own. A layer and a type of their own as well: a game that does not know
  // them passes over them, and one that does can leave them out
  private static final String WOOD_FILL = "woodFill";

  private static void processWoodFill(SourceFeature sourceFeature, FeatureCollector features) {
    var feature = features.polygon("woodFill")
      .setAttr("type", WOOD_FILL);

    setCommonFeatureParams(feature, sourceFeature);
  }

  // What kind of wood grows where, whoever drew the wood. leafType because every version of the reader knows that tag
  private static final String WOOD_TYPE = "woodType";

  private static void processWoodType(SourceFeature sourceFeature, FeatureCollector features) {
    var feature = features.polygon("woodType")
      .setAttr("type", WOOD_TYPE)
      .setAttr("leafType", sourceFeature.getTag("kind"));

    setCommonFeatureParams(feature, sourceFeature);
  }

  // Red and yellow lines along the roads, as cities have mapped them, and where all of them are known. A layer and types of their own
  private static final String KERB_LINES = "kerbLines";
  private static final String KERB_AREAS = "kerbAreas";

  private static void processKerbPaint(SourceFeature sourceFeature, FeatureCollector features) {
    boolean isLine = KERB_LINES.equals(sourceFeature.getSource());
    var feature = (isLine ? features.line("kerbPaint") : features.polygon("kerbPaint"))
      .setAttr("type", isLine ? sourceFeature.getTag("kind") : "paintArea");

    setCommonFeatureParams(feature, sourceFeature);
    // 19 m: a line lies up to 14 m from the edge of the road it belongs to, which may be on the tile next door
    if (isLine) {
      feature.setBufferPixels(8);
    }
  }

  private static Planetiler withFiles(Planetiler planetiler) {
    for (var source : new String[][]{{WOOD_FILL, "tiecuo.woodfill"}, {WOOD_TYPE, "tiecuo.woodtypes"}, {KERB_LINES, "tiecuo.kerblines"}, {KERB_AREAS, "tiecuo.kerbareas"}}) {
      var path = System.getProperty(source[1]);
      if (path != null) {
        planetiler.addShapefileSource(source[0], Path.of(path));
      }
    }
    return planetiler;
  }

  @Override
  public void processFeature('''

RUN = '''    withFiles(Planetiler.create(args)
      .setProfile(new StreetsProfile())
      .addOsmSource("osm", Path.of("data", "sources", "planet.osm.pbf"))
      .addShapefileSource("water", Path.of("data", "sources", "water-polygons-split-3857", "water_polygons.shp")))
'''
OLD_RUN = RUN.replace('withFiles(', '').replace('.shp")))', '.shp"))')

path = sys.argv[1]
with open(path, encoding='utf-8') as f:
    source = f.read()
for old, new in [('    if (sourceFeature.hasTag("highway", "bus_stop")) {', SIGNALS),
                 ('        .setAttr("oneway", StreetsUtils.isRoadwayOneway(sourceFeature))', ROAD_TAGS),
                 ('    if (StreetsUtils.isUnderground(sourceFeature)) {\n      return;\n    }\n', CALL),
                 ('  @Override\n  public void processFeature(', SUPPLY),
                 (OLD_RUN, RUN)]:
    if source.count(old) != 1:
        sys.exit(f'FAIL {path} no longer has this exactly once: {old}')
    source = source.replace(old, new)
with open(path, 'w', encoding='utf-8') as f:
    f.write(source)
