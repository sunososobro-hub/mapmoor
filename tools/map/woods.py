"""Woods OpenStreetMap does not have, from ESA WorldCover 2021 (10 m, CC BY 4.0), as a shapefile for the layer woodFill (#121; run by cut.sh).
  python3 tools/map/woods.py merged.osm.pbf taiwan.poly cover/ water/water_polygons.prj woodfill.shp     needs osmium-tool; pip: numpy shapely rasterio contourpy pyshp
OpenStreetMap wins: where it says what the ground is, nothing is added. The rules and the credit the data needs: docs/woods.md"""
import json, math, multiprocessing, subprocess, sys, tempfile
from pathlib import Path

import contourpy, numpy as np, rasterio, rasterio.features, rasterio.windows, shapely, shapefile

TREES, BUILT = 10, 50             # classes of WorldCover
CELL = 1 / 12000                  # degrees, of its pixels: 9.3 m north, 8.5 m east
BLOCK_ZOOM = 12                   # the seams between blocks are edges of map tiles, so nobody sees them
MARGIN = 24                       # cells read around a block: what crosses a seam is the same from both sides
BLUR = (1, 8, 28, 56, 70, 56, 28, 8, 1)      # about 1.4 cells: round edges instead of squares
TOWN_CELLS, TOWN_FROM, TOWN_PULL = 10, 0.25, 0.6       # how built up it is some 100 m around; from this share on it takes more than half trees
LEAST_M2, LEAST_BESIDE_M2, LEAST_GAP_M2 = 3000, 400, 1000     # a wood on its own; one that goes on a mapped one; a clearing in it
THIN_M = 4                        # strips less than twice this wide are left out
SIMPLE_M = 2.5
M_PER_DEG = 111320

KEYS = ('landuse', 'natural', 'leisure', 'amenity', 'landcover', 'aeroway', 'golf', 'man_made', 'power', 'water', 'wetland', 'waterway',
        'area:highway', 'historic', 'ruins', 'sport', 'quarry', 'shop', 'office', 'public_transport')
TOURISM = ('camp_site', 'caravan_site', 'picnic_site', 'theme_park', 'zoo', 'hotel', 'resort', 'chalet', 'guest_house', 'hostel', 'motel', 'museum')
# these say whose the land is or what shape it has, not what grows there
SAYS_NOTHING = {
    'natural': ('bay', 'strait', 'cape', 'peninsula', 'isthmus', 'valley', 'ridge', 'arete', 'mountain_range', 'massif', 'hill', 'peak', 'volcano', 'cliff',
                'coastline', 'cave_entrance', 'gorge', 'plateau', 'saddle', 'archipelago'),
    'leisure': ('nature_reserve',),
    'landuse': ('military', 'watershed_protection', 'reservoir_watershed', 'protected_area', 'conservation'),
}


def is_wood(tags):
    return tags.get('natural') == 'wood' or tags.get('landuse') == 'forest' or tags.get('landcover') == 'trees'


def is_mangrove(tags):
    """Trees in the mud, drawn as a wetland"""
    return tags.get('wetland') == 'mangrove' and not is_wood(tags)


def is_ground(tags):
    """Whether the map says what the ground is"""
    return any(key in tags and tags[key] != 'no' and tags[key] not in SAYS_NOTHING.get(key, ()) for key in KEYS) or \
        tags.get('tourism') in TOURISM or tags.get('area') == 'yes' and 'highway' in tags


def find_woods(classes, transform, woods, roads):
    """The woods in one piece of WorldCover, before anything mapped is taken out: one geometry, in degrees.
    classes: its numbers; transform: of its upper left corner; woods, roads: shapes of the map that reach into it"""
    shape = classes.shape
    trees = classes == TREES
    known = classes != 0
    town = np.clip(around(classes == BUILT) - TOWN_FROM, 0, 1)
    if len(roads):
        # a road through a wood is one cell or two of something else, and the trees go up to it all the same. In a town that would be the trees along a street
        road = rasterio.features.rasterize(roads, shape, transform=transform, all_touched=True).astype(bool)
        for axis in (0, 1):
            road |= shift(road, 1, axis) | shift(road, -1, axis)
        known &= trees | ~road | (town > 0)
    if len(woods):
        mapped = rasterio.features.rasterize(woods, shape, transform=transform).astype(bool)
        trees, known = trees | mapped, known | mapped          # so that what is added goes right up to them
    weight = blur(known.astype(np.float32))
    share = blur((trees & known).astype(np.float32)) / np.maximum(weight, 1e-3)
    share[weight < 0.05] = 0
    share -= town * TOWN_PULL              # trees along a street and in yards are no wood, a wooded hill in a town is
    rows, columns = shape
    x = transform.c + (np.arange(columns) + 0.5) * transform.a
    y = transform.f + (np.arange(rows) + 0.5) * transform.e
    points, offsets = contourpy.contour_generator(x, y, share, fill_type=contourpy.FillType.OuterOffset).filled(0.5, 2)
    found = [shapely.Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:-1], o[2:])]) for p, o in zip(points, offsets)]
    return shapely.union_all(shapely.make_valid(np.array(found, dtype=object))) if found else shapely.Polygon()


def shift(cells, by, axis):
    moved = np.zeros_like(cells)
    here, there = [slice(None)] * 2, [slice(None)] * 2
    here[axis], there[axis] = (slice(by, None), slice(None, -by)) if by > 0 else (slice(None, by), slice(-by, None))
    moved[tuple(here)] = cells[tuple(there)]
    return moved


def blur(cells):
    for axis in (0, 1):
        cells = sum(shift(cells, i - len(BLUR) // 2, axis) * (b / sum(BLUR)) if i != len(BLUR) // 2 else cells * (b / sum(BLUR)) for i, b in enumerate(BLUR))
    return cells


def around(cells):
    """The share of such cells in the square of TOWN_CELLS to every side; beyond the edge there is what lies at the edge"""
    width = 2 * TOWN_CELLS + 1
    sums = np.pad(cells.astype(np.float32), TOWN_CELLS, mode='edge')
    for axis in (0, 1):
        sums = np.cumsum(np.insert(sums, 0, 0, axis=axis), axis=axis, dtype=np.float64)
        sums = np.take(sums, range(width, sums.shape[axis]), axis=axis) - np.take(sums, range(0, sums.shape[axis] - width), axis=axis)
    return sums / width ** 2


def area_m2(shape, lat):
    return shapely.area(shape) * M_PER_DEG ** 2 * math.cos(math.radians(lat))


def polygons(shape):
    parts = shapely.get_parts(shape)
    return parts[shapely.get_type_id(parts) == 3]


def tidy(shape, mapped, woods, lat):
    """What is left of the woods found once the ground the map knows is out: no crumbs, no strips, no needle holes"""
    degree = 1 / M_PER_DEG
    shape = shapely.simplify(shape, SIMPLE_M * degree)
    if len(mapped):
        shape = shapely.difference(shape, shapely.union_all(mapped))
    # strips go, what stays keeps its edge: the edge along a mapped wood has to stay where that is
    parts = polygons(shape)
    parts = parts[~shapely.is_empty(shapely.buffer(parts, -THIN_M * degree, quad_segs=2))]
    kept = []
    for part in parts:
        core = shapely.buffer(shapely.buffer(part, -THIN_M * degree, quad_segs=2), THIN_M * 1.5 * degree, quad_segs=2)
        for piece in polygons(shapely.intersection(part, core)):
            holes = [hole for hole in piece.interiors if area_m2(shapely.Polygon(hole), lat) >= LEAST_GAP_M2 or is_taken(shapely.Polygon(hole), mapped)]
            kept.append(shapely.Polygon(piece.exterior, holes))
    beside = shapely.STRtree(woods)
    return [piece for piece in kept if area_m2(piece, lat) >= LEAST_M2 or
            area_m2(piece, lat) >= LEAST_BESIDE_M2 and len(beside.query(piece, predicate='dwithin', distance=degree))]


def is_taken(hole, mapped):
    return any(shapely.intersects(hole, shape) for shape in mapped)


def tile_box(x, y, zoom):
    def lat(row):
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / 2 ** zoom))))
    return x / 2 ** zoom * 360 - 180, lat(y + 1), (x + 1) / 2 ** zoom * 360 - 180, lat(y)


def tiles_over(west, south, east, north, zoom):
    def row(lat):
        return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** zoom)
    return [(x, y) for x in range(int((west + 180) / 360 * 2 ** zoom), int((east + 180) / 360 * 2 ** zoom) + 1) for y in range(row(north), row(south) + 1)]


def read_cover(folder, west, south, east, north):
    """The classes of a box and where its corner is. 0 where there is no file"""
    top, left = math.floor((90 - north) / CELL) - MARGIN, math.floor((west + 180) / CELL) - MARGIN
    rows, columns = math.ceil((90 - south) / CELL) + MARGIN - top, math.ceil((east + 180) / CELL) + MARGIN - left
    out = np.zeros((rows, columns), np.uint8)
    for path in sorted(Path(folder).glob('*.tif')):
        with rasterio.open(path) as file:
            if abs(file.transform.a - CELL) > 1e-12 or abs(file.transform.e + CELL) > 1e-12:
                sys.exit(f'FAIL {path} is not of the grid expected: {file.transform}')
            r, c = round((90 - file.transform.f) / CELL) - top, round((file.transform.c + 180) / CELL) - left
            r0, c0, r1, c1 = max(0, r), max(0, c), min(rows, r + file.height), min(columns, c + file.width)
            if r0 < r1 and c0 < c1:
                out[r0:r1, c0:c1] = file.read(1, window=rasterio.windows.Window(c0 - c, r0 - r, c1 - c0, r1 - r0))
    return out, rasterio.Affine(CELL, 0, left * CELL - 180, 0, -CELL, 90 - top * CELL)


def read_export(osm, filters, kind):
    """(shapes, tags) of what osmium finds"""
    with tempfile.TemporaryDirectory(dir='.') as folder:
        subprocess.run(['osmium', 'tags-filter', osm, *filters, '-o', f'{folder}/some.osm.pbf'], check=True)
        subprocess.run(['osmium', 'export', f'{folder}/some.osm.pbf', f'--geometry-types={kind}', '-f', 'geojsonseq', '-o', f'{folder}/some.geojsonseq'], check=True)
        with open(f'{folder}/some.geojsonseq') as file:
            lines = [line.strip('\x1e\n') for line in file]
    return shapely.from_geojson(lines), [json.loads(line)['properties'] for line in lines]


class World:
    """What every process works with: filled before they start"""


def do_block(tile):
    box = tile_box(*tile, BLOCK_ZOOM)
    lat = (box[1] + box[3]) / 2
    classes, transform = read_cover(World.cover, *box)
    if not (classes == TREES).any():
        return tile, []
    reach = shapely.box(transform.c, transform.f + transform.e * classes.shape[0], transform.c + transform.a * classes.shape[1], transform.f)
    near = {name: shapes[np.sort(tree.query(reach, predicate='intersects'))] for name, (shapes, tree) in World.shapes.items()}
    found = find_woods(classes, transform, near['woods'], near['roads'])
    found = shapely.intersection(found, World.border)
    clip = shapely.box(*box)
    pieces = [part for piece in tidy(found, clipped(np.concatenate([near['ground'], near['woods']]), reach), near['woods'], lat)
              for part in polygons(shapely.intersection(piece, clip))]
    return tile, [shapely.to_wkb(piece) for piece in pieces if area_m2(piece, lat) > 50]


def clipped(shapes, box):
    return shapely.make_valid(shapely.intersection(shapely.make_valid(shapes), box)) if len(shapes) else shapes


def read_poly(path):
    rings, ring = [], None
    for line in open(path).read().splitlines()[1:]:
        parts = line.split()
        if len(parts) == 2 and ring is not None:
            ring.append((float(parts[0]), float(parts[1])))
        elif parts == ['END']:
            if ring:
                rings.append(shapely.Polygon(ring))
            ring = None
        elif parts:
            ring = []
    return shapely.union_all(rings)


def to_mercator(points):
    x, y = points[:, 0], points[:, 1]
    return np.column_stack([x * 20037508.342789244 / 180, np.arcsinh(np.tan(np.radians(y))) * 6378137])


def write(pieces, prj, out):
    for suffix in ('.shp', '.shx', '.dbf'):                     # of an earlier cut in the same folder: pyshp would go on in them
        Path(out).with_suffix(suffix).unlink(missing_ok=True)
    with shapefile.Writer(out, shapeType=shapefile.POLYGON) as file:
        file.field('id', 'N', 9)
        for i, piece in enumerate(pieces):
            piece = shapely.orient_polygons(piece)             # a shapefile has its outer rings clockwise: the other way round
            file.poly([to_mercator(shapely.get_coordinates(ring))[::-1].tolist() for ring in (piece.exterior, *piece.interiors)])
            file.record(i)
    Path(out).with_suffix('.prj').write_bytes(Path(prj).read_bytes())


def main(osm, poly, cover, prj, out):
    World.cover, World.border = cover, read_poly(poly)
    shapes, tags = read_export(osm, [f'a/{key}' for key in (*KEYS, 'tourism', 'highway')], 'polygon')
    wood = np.array([is_wood(t) for t in tags])
    ground = np.array([is_ground(t) for t in tags]) & ~wood
    roads, road_tags = read_export(osm, ['w/highway'], 'linestring')
    wide = np.array([t.get('highway') not in ('footway', 'path', 'steps', 'bridleway', 'proposed', 'platform') and t.get('tunnel', 'no') == 'no' for t in road_tags])
    World.shapes = {name: (some, shapely.STRtree(some)) for name, some in (('woods', shapes[wood]), ('ground', shapes[ground]), ('roads', roads[wide]))}
    print(f'OpenStreetMap: {wood.sum()} woods, {ground.sum()} other areas that say what the ground is, {wide.sum()} roads')
    shapely.prepare(World.border)
    blocks = [tile for tile in tiles_over(*World.border.bounds, BLOCK_ZOOM) if shapely.intersects(World.border, shapely.box(*tile_box(*tile, BLOCK_ZOOM)))]
    with multiprocessing.get_context('fork').Pool() as pool:
        done = dict(pool.imap_unordered(do_block, blocks, chunksize=4))
    pieces = [shapely.from_wkb(piece) for tile in sorted(done) for piece in done[tile]]
    mangroves = shapely.make_valid(shapes[[is_mangrove(t) for t in tags]])
    pieces += [piece for piece in polygons(shapely.intersection(mangroves, World.border)) if area_m2(piece, 24) > 50]
    write(pieces, prj, out)
    print(f'OpenStreetMap: {len(mangroves)} mangroves, drawn as wetland')
    km2 = sum(area_m2(piece, shapely.get_y(shapely.centroid(piece))) for piece in pieces) / 1e6
    print(f'WorldCover: {len(pieces)} woods added in {len(blocks)} blocks, {km2:.0f} km², {sum(shapely.get_num_coordinates(piece) for piece in pieces)} points')
    import woods_report
    woods_report.report(World, shapes, tags, pieces)
    if km2 < 300:
        sys.exit('FAIL far less than usual')


if __name__ == '__main__':
    main(*sys.argv[1:])
