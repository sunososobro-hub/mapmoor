"""On a pull request: cut a made-up corner and look that the new kinds arrive (map-try.yml, by way of try.sh).
  python3 tools/map/try.py write try.osm      then seawalls.py of it, and cut it to try.mbtiles with -Dtiecuo.seawalls
  python3 tools/map/try.py woods water/water_polygons.prj      the woods that come from files of their own
  python3 tools/map/try.py read try.mbtiles"""
import gzip, sqlite3, struct, sys

OSM = '''<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
 <node id="1" version="1" lat="25.001" lon="121.001"><tag k="highway" v="traffic_signals"/></node>
 <node id="2" version="1" lat="25.002" lon="121.002"/>
 <node id="3" version="1" lat="25.002" lon="121.003"/>
 <node id="4" version="1" lat="25.003" lon="121.003"/>
 <node id="6" version="1" lat="25.004" lon="121.004"><tag k="shop" v="beverages"/><tag k="name" v="try-drinks"/></node>
 <node id="7" version="1" lat="25.005" lon="121.005"><tag k="railway" v="subway_entrance"/><tag k="layer" v="-1"/><tag k="name" v="try-metro"/></node>
 <node id="8" version="1" lat="25.006" lon="121.006"><tag k="amenity" v="fuel"/><tag k="name" v="try-fuel"/></node>
 <node id="9" version="1" lat="25.0060" lon="121.0010"/>
 <node id="10" version="1" lat="25.0060" lon="121.0020"/>
 <node id="11" version="1" lat="25.0070" lon="121.0020"/>
 <node id="12" version="1" lat="25.0080" lon="121.0010"/>
 <node id="13" version="1" lat="25.0080" lon="121.0020"/>
 <node id="14" version="1" lat="25.0090" lon="121.0020"/>
 <node id="17" version="1" lat="25.0030" lon="121.0060"/>
 <node id="18" version="1" lat="25.0030" lon="121.0070"/>
 <node id="19" version="1" lat="25.0040" lon="121.0070"/>
 <node id="101" version="1" lat="25.0010" lon="121.0010"/>
 <node id="102" version="1" lat="25.0010" lon="121.0090"/>
 <node id="103" version="1" lat="25.0014" lon="121.0020"/>
 <node id="104" version="1" lat="25.0014" lon="121.0030"/>
 <node id="105" version="1" lat="25.0060" lon="121.0030"/>
 <node id="106" version="1" lat="25.0060" lon="121.0040"/>
 <node id="107" version="1" lat="25.0012" lon="121.0040"/>
 <node id="108" version="1" lat="25.0012" lon="121.0050"/>
 <node id="109" version="1" lat="25.0017" lon="121.0060"/>
 <node id="110" version="1" lat="25.0017" lon="121.0070"/>
 <node id="111" version="1" lat="25.0045" lon="121.0080"/>
 <node id="112" version="1" lat="25.0045" lon="121.0090"/>
 <node id="113" version="1" lat="25.0030" lon="121.0080"/>
 <node id="114" version="1" lat="25.0030" lon="121.0090"/>
 <node id="115" version="1" lat="25.0035" lon="121.0080"/>
 <node id="116" version="1" lat="25.0035" lon="121.0090"/>
 <node id="117" version="1" lat="25.0038" lon="121.0090"/>
 <node id="118" version="1" lat="25.0085" lon="121.0080"/>
 <node id="119" version="1" lat="25.0085" lon="121.0090"/>
 <node id="120" version="1" lat="25.0095" lon="121.0010"/>
 <node id="121" version="1" lat="25.0095" lon="121.0020"/>
 <node id="122" version="1" lat="25.0095" lon="121.0030"/>
 <node id="123" version="1" lat="25.0095" lon="121.0040"/>
 <node id="124" version="1" lat="25.0095" lon="121.0050"/>
 <node id="125" version="1" lat="25.0095" lon="121.0060"/>
 <node id="126" version="1" lat="25.0095" lon="121.0070"/>
 <node id="127" version="1" lat="25.0095" lon="121.0080"/>
 <node id="128" version="1" lat="25.0090" lon="121.0050"/>
 <node id="129" version="1" lat="25.0090" lon="121.0060"/>
 <node id="130" version="1" lat="25.0065" lon="121.0030"/>
 <node id="131" version="1" lat="25.0065" lon="121.0038"/>
 <node id="132" version="1" lat="25.0072" lon="121.0038"/>
 <node id="133" version="1" lat="25.0072" lon="121.0030"/>
 <node id="134" version="1" lat="25.0075" lon="121.0030"/>
 <node id="135" version="1" lat="25.0075" lon="121.0034"/>
 <node id="136" version="1" lat="25.0078" lon="121.0034"/>
 <node id="137" version="1" lat="25.0082" lon="121.0030"/>
 <node id="138" version="1" lat="25.0082" lon="121.0034"/>
 <node id="139" version="1" lat="25.0085" lon="121.0034"/>
 <node id="140" version="1" lat="25.0044" lon="121.0010"/>
 <node id="141" version="1" lat="25.0044" lon="121.0014"/>
 <node id="142" version="1" lat="25.0047" lon="121.0014"/>
 <node id="143" version="1" lat="25.0050" lon="121.0010"/>
 <node id="144" version="1" lat="25.0050" lon="121.0020"/>
 <node id="145" version="1" lat="25.0053" lon="121.0010"/>
 <node id="146" version="1" lat="25.0053" lon="121.0020"/>
 <node id="150" version="1" lat="25.0020" lon="121.0045"><tag k="highway" v="crossing"/><tag k="crossing" v="marked"/><tag k="crossing:markings" v="zebra"/></node>
 <node id="151" version="1" lat="25.0022" lon="121.0045"><tag k="highway" v="crossing"/></node>
 <node id="152" version="1" lat="25.0024" lon="121.0045"><tag k="barrier" v="lift_gate"/></node>
 <node id="153" version="1" lat="25.0026" lon="121.0045"><tag k="barrier" v="bollard"/></node>
 <node id="154" version="1" lat="25.0028" lon="121.0045"><tag k="tourism" v="guest_house"/><tag k="name" v="try-inn"/></node>
 <node id="155" version="1" lat="25.0030" lon="121.0045"><tag k="amenity" v="place_of_worship"/><tag k="religion" v="taoist"/><tag k="name" v="try-temple"/></node>
 <node id="156" version="1" lat="25.0032" lon="121.0045"><tag k="tourism" v="viewpoint"/></node>
 <way id="15" version="1"><nd ref="9"/><nd ref="10"/><nd ref="11"/><nd ref="9"/><tag k="leisure" v="marina"/><tag k="natural" v="water"/><tag k="seamark:type" v="harbour"/></way>
 <way id="16" version="1"><nd ref="12"/><nd ref="13"/><nd ref="14"/><nd ref="12"/><tag k="man_made" v="breakwater"/></way>
 <way id="20" version="1"><nd ref="17"/><nd ref="18"/><nd ref="19"/><nd ref="17"/><tag k="man_made" v="quay"/><tag k="surface" v="paving_stones"/></way>
 <way id="5" version="1"><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="2"/><tag k="building" v="yes"/><tag k="shop" v="convenience"/><tag k="brand" v="7-Eleven"/></way>
 <way id="201" version="1"><nd ref="101"/><nd ref="102"/><tag k="natural" v="coastline"/></way>
 <way id="202" version="1"><nd ref="103"/><nd ref="104"/><tag k="man_made" v="dyke"/><tag k="width" v="4"/><tag k="material" v="concrete"/></way>
 <way id="203" version="1"><nd ref="105"/><nd ref="106"/><tag k="man_made" v="dyke"/></way>
 <way id="204" version="1"><nd ref="107"/><nd ref="108"/><tag k="barrier" v="retaining_wall"/></way>
 <way id="205" version="1"><nd ref="109"/><nd ref="110"/><tag k="barrier" v="retaining_wall"/></way>
 <way id="206" version="1"><nd ref="111"/><nd ref="112"/><tag k="man_made" v="breakwater"/><tag k="surface" v="rock"/></way>
 <way id="207" version="1"><nd ref="113"/><nd ref="114"/><tag k="man_made" v="groyne"/></way>
 <way id="208" version="1"><nd ref="115"/><nd ref="116"/><nd ref="117"/><nd ref="115"/><tag k="man_made" v="groyne"/></way>
 <way id="209" version="1"><nd ref="118"/><nd ref="119"/><tag k="man_made" v="groyne"/></way>
 <way id="210" version="1"><nd ref="120"/><nd ref="121"/><tag k="highway" v="primary"/><tag k="bridge" v="yes"/><tag k="layer" v="1"/></way>
 <way id="211" version="1"><nd ref="122"/><nd ref="123"/><tag k="railway" v="rail"/><tag k="bridge" v="viaduct"/></way>
 <way id="214" version="1"><nd ref="128"/><nd ref="129"/><tag k="highway" v="footway"/><tag k="bridge" v="yes"/><tag k="bridge:structure" v="suspension"/><tag k="layer" v="1"/></way>
 <way id="212" version="1"><nd ref="124"/><nd ref="125"/><tag k="highway" v="primary"/><tag k="bridge" v="no"/></way>
 <way id="213" version="1"><nd ref="126"/><nd ref="127"/><tag k="highway" v="primary"/><tag k="ref" v="台7乙"/><tag k="name" v="三民路"/><tag k="sidewalk" v="no"/></way>
 <way id="220" version="1"><nd ref="130"/><nd ref="131"/><nd ref="132"/><nd ref="133"/><nd ref="130"/><tag k="landuse" v="retail"/></way>
 <way id="221" version="1"><nd ref="134"/><nd ref="135"/><nd ref="136"/><nd ref="134"/><tag k="leisure" v="park"/></way>
 <way id="222" version="1"><nd ref="137"/><nd ref="138"/><nd ref="139"/><nd ref="137"/><tag k="building" v="temple"/><tag k="amenity" v="place_of_worship"/></way>
 <way id="223" version="1"><nd ref="140"/><nd ref="141"/><nd ref="142"/><nd ref="140"/><tag k="building" v="yes"/><tag k="tourism" v="hotel"/></way>
 <way id="224" version="1"><nd ref="143"/><nd ref="144"/><tag k="barrier" v="retaining_wall"/><tag k="height" v="2.5"/></way>
 <way id="225" version="1"><nd ref="145"/><nd ref="146"/><tag k="highway" v="secondary"/><tag k="sidewalk:left" v="separate"/><tag k="sidewalk:right" v="no"/></way>
</osm>
'''

# layer seaBarrier (#1081): what has to be in it, (type, MVT geometry: 2 line, 3 area) -> the ways. Nothing else: the breakwater
# drawn closed (16) is in layer harbour; the far dike and wall, the groyne 830 m inland (209) and the coast stay out
SEA_BARRIERS = {('seaWall', 2): {202, 204}, ('seaBreakwater', 2): {206}, ('seaGroyne', 2): {207}, ('seaGroyne', 3): {208}}


# layer bridge (#686): the road and the viaduct, not bridge=no (212) and not a road on the ground (213)
BRIDGES = {210: (1, None), 211: (None, None), 214: (1, 'suspension')}   # osmId: its OSM layer, left out when 0, and bridge:structure, left out when not said

# layers woodFill and woodType (#121, #141): a wood nobody drew, one half bamboo and the other planted cedars
WOODS = {('woodFill', 'woodFill', None), ('woodType', 'woodType', 'bamboo'), ('woodType', 'woodType', 'plantedConifer')}

# layer kerbPaint (#175): two lines and where all of them are known. (type, MVT geometry)
KERB_PAINT = {('redLine', 2), ('yellowLine', 2), ('paintArea', 3)}


# the layers of #155: (layer, MVT geometry: 1 point, 2 line, 3 area) -> osmId: all it says beside type, osmId and osmType. Nothing else: not the
# retaining wall by the sea (204, in seaBarrier), not a bollard (153) nor a viewpoint (156)
EXTRAS = {('landUse', 3): {220: {'landuse': 'retail'}}, ('park', 3): {221: {}},
          ('worship', 1): {155: {'religion': 'taoist', 'name': 'try-temple'}}, ('worship', 3): {222: {}},
          ('crossing', 1): {150: {'crossing': 'marked', 'crossing:markings': 'zebra'}, 151: {}}, ('gate', 1): {152: {'barrier': 'lift_gate'}},
          ('retainingWall', 2): {205: {}, 224: {'height': 2.5}},
          ('lodging', 1): {154: {'tourism': 'guest_house', 'name': 'try-inn'}, 223: {'tourism': 'hotel'}}}
EXTRA_TYPES = {'worship': 'placeOfWorship'}      # of the others the type is the name of the layer
# and what the roads say: nothing (212) is not the same as no (213)
ROADS = {212: {}, 213: {'ref': '台7乙', 'name': '三民路', 'sidewalk': 'no'}, 225: {'sidewalk:left': 'separate', 'sidewalk:right': 'no'}}
ROAD_KEYS = ('ref', 'name', 'sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right')


def write_woods(prj):
    import shapely
    import foresttypes, kerbpaint, woods
    west, east = shapely.box(121.006, 25.005, 121.0075, 25.008), shapely.box(121.0075, 25.005, 121.009, 25.008)
    woods.write([shapely.union(west, east)], prj, 'try-woodfill.shp')
    foresttypes.write([(west, foresttypes.NUMBER['bamboo']), (east, foresttypes.NUMBER['plantedConifer'])], prj, 'try-woodtypes.shp')
    kerbpaint.write([(shapely.LineString([(121.002, 25.0091), (121.003, 25.0091)]), kerbpaint.RED), (shapely.LineString([(121.003, 25.0091), (121.004, 25.0091)]), kerbpaint.YELLOW)],
                    [(shapely.box(121.0015, 25.0085, 121.0045, 25.0095), 'try')], prj, 'try-kerblines.shp', 'try-kerbareas.shp')


def fields(data):
    """(number, value) of a protobuf message: a number for wire type 0, else the bytes"""
    i = 0

    def varint():
        nonlocal i
        value = shift = 0
        while True:
            byte = data[i]
            i += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    while i < len(data):
        key = varint()
        number, wire = key >> 3, key & 7
        if wire == 0:
            yield number, varint()
        else:
            size = varint() if wire == 2 else {1: 8, 5: 4}[wire]
            yield number, data[i:i + size]
            i += size


def features(tile):
    """(layer, tags, geometry type, geometry) of an unpacked vector tile"""
    for number, layer in fields(tile):
        if number != 3:
            continue
        parts = list(fields(layer))
        name = next(v for n, v in parts if n == 1).decode()
        keys = [v.decode() for n, v in parts if n == 3]
        values = [value(v) for n, v in parts if n == 4]
        for n, feature in parts:
            if n != 2:
                continue
            own = dict(fields(feature))
            numbers = list(varints(own.get(2, b'')))
            tags = {keys[numbers[i]]: values[numbers[i + 1]] for i in range(0, len(numbers), 2)}
            yield name, tags, own.get(3, 0), own.get(4, b'')


def varints(data):
    value = shift = 0
    for byte in data:
        value |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            yield value
            value = shift = 0


def value(data):
    """A string, or a number as the game reads it: sint and double"""
    number, raw = next(fields(data))
    if number == 1:
        return raw.decode()
    if number == 3:
        return struct.unpack('<d', raw)[0]
    return (raw >> 1) ^ -(raw & 1) if number == 6 else raw


if sys.argv[1] == 'write':
    with open(sys.argv[2], 'w') as f:
        f.write(OSM)
elif sys.argv[1] == 'woods':
    write_woods(sys.argv[2])
else:
    found = {}
    barriers, tags_of = {}, {}
    bridges = {}
    woods, kerbs = set(), set()
    extras, roads = {}, {}
    for zoom, data in sqlite3.connect(sys.argv[2]).execute('select zoom_level, tile_data from tiles'):
        data = gzip.decompress(data)
        for word in (b'trafficSignals', b'supply', b'7-Eleven', b'shops', b'try-drinks', b'try-metro', b'try-fuel', b'harbourBasin', b'harbourLand', b'harbourType', b'breakwater', b'paving_stones'):
            if word in data:
                found.setdefault(word.decode(), set()).add(zoom)
        for layer, tags, kind, _ in features(data):
            if layer in ('woodFill', 'woodType'):
                if zoom != 16 or kind != 3:
                    sys.exit(f'FAIL {layer} at zoom {zoom}, geometry {kind}')
                woods.add((layer, tags.get('type'), tags.get('leafType')))
            if layer == 'kerbPaint':
                if zoom != 16 or set(tags) != {'type'}:
                    sys.exit(f'FAIL kerbPaint at zoom {zoom}, tags {tags}')
                kerbs.add((tags['type'], kind))
            if layer in {name for name, _ in EXTRAS}:
                if zoom != (14 if layer == 'lodging' else 16) or tags['type'] != EXTRA_TYPES.get(layer, layer):
                    sys.exit(f'FAIL {layer} at zoom {zoom}: {tags}')
                extras.setdefault((layer, kind), {})[tags['osmId']] = {key: value for key, value in tags.items() if key not in ('type', 'osmId', 'osmType')}
            if layer == 'highways' and tags['osmId'] in ROADS:
                roads[tags['osmId']] = {key: tags[key] for key in ROAD_KEYS if key in tags}
            if layer == 'bridge':
                if zoom != 16 or kind != 2:
                    sys.exit(f'FAIL bridge at zoom {zoom}, geometry {kind}')
                bridges[tags['osmId']] = (tags.get('layer'), tags.get('bridge:structure'))
            if layer == 'seaBarrier':
                if zoom != 16:
                    sys.exit(f'FAIL seaBarrier at zoom {zoom}')
                barriers.setdefault((tags['type'], kind), set()).add(tags['osmId'])
                tags_of[tags['osmId']] = tags
    print(woods)
    if woods != WOODS:
        sys.exit('FAIL the woods are not as expected')
    print(kerbs)
    if kerbs != KERB_PAINT:
        sys.exit('FAIL the painted lines are not as expected')
    print(extras, roads)
    if extras != EXTRAS or roads != ROADS:
        sys.exit('FAIL the layers and road tags of #155 are not as expected')
    print(bridges)
    if bridges != BRIDGES:
        sys.exit('FAIL the bridges are not as expected')
    print(barriers)
    if barriers != SEA_BARRIERS:
        sys.exit('FAIL the sea barriers are not as expected')
    # the types the game reads them with: a width that is not a double reads as nothing
    if (tags_of[202].get('width'), tags_of[202].get('material'), tags_of[206].get('surface')) != (4.0, 'concrete', 'rock'):
        sys.exit(f'FAIL tags of the sea barriers: {tags_of[202]} {tags_of[206]}')
    if not isinstance(tags_of[202]['width'], float):
        sys.exit('FAIL width is not a double')
    print(found)
    expected = {'trafficSignals': {16}, 'harbourBasin': {16}, 'harbourLand': {16}, 'harbourType': {16}, 'breakwater': {16}, 'paving_stones': {16}, **{word: {14} for word in ('supply', '7-Eleven', 'shops', 'try-drinks', 'try-metro', 'try-fuel')}}
    if found != expected:
        sys.exit('FAIL not as expected')
