"""What kind of wood grows where, from the forest type map of the 4th national forest survey (Ministry of Agriculture, Open Government Data License 1.0),
as a shapefile for the layer woodType (#141; run by cut.sh). The rules and the credit the data needs: docs/forest-types.md
  python3 tools/map/foresttypes.py download forest/                                         a zip of 450 MB, slowly: about 6 minutes
  python3 tools/map/foresttypes.py merged.osm.pbf taiwan.poly forest/ water/water_polygons.prj woodtypes.shp     needs osmium-tool; pip: woods-needs.txt
OpenStreetMap wins: a wood that says there what its trees are keeps that."""
import concurrent.futures, hashlib, json, multiprocessing, re, shutil, sys, time, urllib.request, zipfile
from pathlib import Path

import numpy as np, rasterio, rasterio.features, shapely, shapefile

import woods
from woods import BLOCK_ZOOM, CELL, M_PER_DEG, MARGIN

LIST = 'https://data.moa.gov.tw/api/FileToJson.ashx?DataId=E31&DataTable=OpenDataList'
KNOWN = '2e6acf6325b1d9f6b4ebdd16bf8c33125209643d410e1229b957ac0f4f3c755f'          # the file the rules were made with, of February 2025
PART = 8 << 20

# The names of src/forestTypes.ts, which the tiles carry; the numbers are only for the grid here
KINDS = ('', 'broadleaved', 'conifer', 'plantedConifer', 'mixed', 'plantedMixed', 'bamboo', 'mixedBamboo', 'mangrove', 'windbreak')
NUMBER = {kind: i for i, kind in enumerate(KINDS)}
# TypeName of the survey -> (natural, planted). Young plantations, bare ground and shade say nothing: what stands around them goes on there
TYPES = {
    '闊葉樹林型': ('broadleaved', 'broadleaved'), '針葉樹林型': ('conifer', 'plantedConifer'),
    '針闊葉樹混淆': ('mixed', 'plantedMixed'), '針闊葉樹混': ('mixed', 'plantedMixed'),
    '竹林': ('bamboo', 'bamboo'), '竹闊混淆林': ('mixedBamboo', 'mixedBamboo'), '竹針混淆林': ('mixedBamboo', 'mixedBamboo'), '竹針闊混淆林': ('mixedBamboo', 'mixedBamboo'),
    '待成林地': ('', ''), '裸露地': ('', ''), '陰影': ('', ''),
}
PLANTED = ('生產性人工林', '保護性人工林')        # Function: plantations, for timber and for protection. Its numbers (FunctionTy) are missing in four shapes out of ten
BY_THE_SEA_M = 1000               # a planted broadleaved wood nearer than that to the coast is one against the wind

REACH = 6                         # cells the types go on beyond the edge of the survey: its woods and those of the map do not end in the same place
LEAST_CELLS = 24                  # patches smaller than that, 0.2 ha, go to what lies around them
SIMPLE_CELLS = 1.6

NEEDLES = ('cryptomeria', 'pinus', 'chamaecyparis', 'tsuga', 'abies', 'picea', 'cunninghamia', 'taiwania', 'calocedrus', 'juniperus', 'pseudotsuga', 'taxus')
BAMBOOS = ('bambus', 'phyllostachys', 'dendrocalamus', 'bamboo', 'pseudosasa', 'yushania', '竹')
MANGROVES = ('kandelia', 'avicennia', 'rhizophora', 'lumnitzera', 'mangrove', '水筆仔', '海茄苳', '五梨跤')


def ask(url, **headers):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'} | headers), timeout=90)


def again(job):
    """Their server drops a connection now and then"""
    for wait in (5, 20, 60, 0):
        try:
            return job()
        except OSError as error:
            if not wait:
                raise
            print(f'again in {wait} s: {error}', flush=True)
            time.sleep(wait)


def download(folder):
    folder = Path(folder)
    folder.mkdir(exist_ok=True)
    if list(folder.glob('*.shp')):
        return
    url = again(lambda: json.load(ask(LIST)))[0]['FileUrl']

    def size():
        with ask(url, Range='bytes=0-0') as answer:
            return int(re.search(r'/(\d+)$', answer.headers['Content-Range'])[1])

    def part(start):
        def job():
            with ask(url, Range=f'bytes={start}-{min(total, start + PART) - 1}') as answer:
                data = answer.read()
            if answer.status != 206 or len(data) != min(total, start + PART) - start:
                raise OSError(f'{len(data)} bytes, HTTP {answer.status}')
            return data
        return again(job)
    total, start, packed = again(size), time.time(), folder / 'types.zip'
    with concurrent.futures.ThreadPoolExecutor(4) as pool, open(packed, 'wb') as out:
        for data in pool.map(part, range(0, total, PART)):
            out.write(data)
    with open(packed, 'rb') as file:
        digest = hashlib.file_digest(file, 'sha256').hexdigest()
    print(f'Forest types: {total} bytes in {time.time() - start:.0f} s, sha256 {digest}{"" if digest == KNOWN else ": NOT the file the rules were made with"}')
    with zipfile.ZipFile(packed) as pack:
        for info in pack.infolist():
            if not info.is_dir():
                with pack.open(info) as file, open(folder / f'types{Path(info.filename).suffix}', 'wb') as out:
                    shutil.copyfileobj(file, out, 1 << 22)
    packed.unlink()


def read_survey(folder):
    """(shapes in degrees, numbers of KINDS, those that are planted and broadleaved)"""
    import pyogrio.raw, pyproj
    path, = Path(folder).glob('*.shp')
    meta, _, shapes, (names, functions) = pyogrio.raw.read(path, columns=['TypeName', 'Function'], force_2d=True)
    unknown = sorted({str(name) for name in names} - set(TYPES))
    if unknown:
        sys.exit(f'FAIL the survey has types nobody has thought of: {unknown}')
    planted = np.isin(functions.astype(str), PLANTED)
    numbers = np.array([NUMBER[TYPES[name][p]] for name, p in zip(names, planted.astype(int))], np.uint8)
    shapes = shapely.simplify(shapely.from_wkb(shapes), 3, preserve_topology=False)
    some = (numbers > 0) & ~shapely.is_empty(shapes) & (shapely.area(shapes) > 50)
    shapes, numbers, planted = shapes[some], numbers[some], planted[some]
    to = pyproj.Transformer.from_crs(meta['crs'], 4326, always_xy=True)
    shapes = shapely.transform(shapes, lambda points: np.column_stack(to.transform(points[:, 0], points[:, 1])))
    return shapes, numbers, planted & (numbers == NUMBER['broadleaved'])


def get_kind(tags):
    """What OpenStreetMap says of the trees of a wood, '' for nothing"""
    words = ' '.join(str(tags.get(key, '')) for key in ('genus', 'species', 'taxon', 'genus:zh', 'species:zh', 'taxon:zh', 'trees', 'wood', 'produce')).lower()
    if is_mangrove(tags) or any(word in words for word in MANGROVES):
        return 'mangrove'
    if any(word in words for word in BAMBOOS):
        return 'bamboo'
    if 'casuarina' in words or '木麻黃' in words:
        return 'windbreak'
    leaves = tags.get('leaf_type', '')
    if leaves == 'needleleaved' or any(word in words for word in NEEDLES) or tags.get('wood') == 'coniferous':
        return 'plantedConifer' if tags.get('landuse') == 'forest' else 'conifer'
    return {'broadleaved': 'broadleaved', 'mixed': 'mixed'}.get(leaves) or {'deciduous': 'broadleaved', 'evergreen': 'broadleaved', 'mixed': 'mixed'}.get(tags.get('wood'), '')


def is_mangrove(tags):
    return tags.get('wetland') == 'mangrove'


# The map often knows the leaves only: where the survey agrees with that, its word is the better one
AGREES = {'broadleaved': ('broadleaved', 'windbreak', 'bamboo', 'mixedBamboo'), 'conifer': ('conifer', 'plantedConifer'), 'plantedConifer': ('conifer', 'plantedConifer'),
          'mixed': ('mixed', 'plantedMixed'), 'bamboo': ('bamboo',)}


def paint(shapes, values, like, transform):
    if not len(shapes):
        return np.zeros(like, np.uint8)
    return rasterio.features.rasterize(zip(shapes, values.tolist()), like, transform=transform, dtype=np.uint8)


def spread(cells, reach):
    """What is not known takes the type of the nearest cell, so many cells far"""
    cells = cells.copy()
    for _ in range(reach):
        for axis, by in ((0, 1), (0, -1), (1, 1), (1, -1)):
            there = woods.shift(cells, by, axis)
            cells = np.where(cells == 0, there, cells)
    return cells


def smooth(cells):
    """Every cell takes what most of those around it are: round edges, no lonely cells"""
    kinds = [kind for kind in np.unique(cells)]
    if len(kinds) < 2:
        return cells
    return np.array(kinds, np.uint8)[np.argmax([woods.blur((cells == kind).astype(np.float32)) for kind in kinds], axis=0)]


def find_types(survey, mapped, near_sea):
    """One number of KINDS for every cell. survey: (cells, cells that are planted and broadleaved); mapped: what OpenStreetMap says; near_sea: bool"""
    cells, planted = survey
    cells = np.where(planted & near_sea & (cells == NUMBER['broadleaved']), NUMBER['windbreak'], cells).astype(np.uint8)
    cells = spread(cells, REACH)
    for kind in np.unique(mapped[mapped > 0]):
        agrees = np.isin(cells, [NUMBER[k] for k in AGREES.get(KINDS[kind], (KINDS[kind],))])
        cells = np.where((mapped == kind) & ~agrees, kind, cells).astype(np.uint8)
    cells = rasterio.features.sieve(cells, LEAST_CELLS, connectivity=4)
    return rasterio.features.sieve(smooth(cells), LEAST_CELLS, connectivity=4)


def outline(cells, transform):
    """(shapes, numbers): together they cover what the cells do, without gaps between them"""
    found = [(shapely.Polygon(shape['coordinates'][0], shape['coordinates'][1:]), int(value))
             for shape, value in rasterio.features.shapes(cells, mask=cells > 0, connectivity=4, transform=transform)]
    if not found:
        return np.array([], dtype=object), np.array([], np.uint8)
    shapes, numbers = np.array([shape for shape, _ in found], dtype=object), np.array([value for _, value in found], np.uint8)
    return shapely.coverage_simplify(shapes, SIMPLE_CELLS * CELL), numbers


class World:
    """What every process works with: filled before they start"""


def do_block(tile):
    west, south, east, north = woods.tile_box(*tile, BLOCK_ZOOM)
    top, left = int(np.floor((90 - north) / CELL)) - MARGIN, int(np.floor((west + 180) / CELL)) - MARGIN
    like = int(np.ceil((90 - south) / CELL)) + MARGIN - top, int(np.ceil((east + 180) / CELL)) + MARGIN - left
    transform = rasterio.Affine(CELL, 0, left * CELL - 180, 0, -CELL, 90 - top * CELL)
    reach = shapely.box(transform.c, transform.f - CELL * like[0], transform.c + CELL * like[1], transform.f)

    def near(name):
        shapes, values, tree = World.shapes[name]
        at = np.sort(tree.query(reach, predicate='intersects'))
        return shapes[at], values[at]
    survey, mapped = near('survey'), near('mapped')
    if not len(survey[0]) and not len(mapped[0]):
        return tile, []
    planted = near('planted')
    cells = find_types((paint(*survey, like, transform), paint(*planted, like, transform).astype(bool)), paint(*mapped, like, transform),
                       paint(*near('coast'), like, transform).astype(bool))
    shapes, numbers = outline(cells, transform)
    clip, found = shapely.box(west, south, east, north), []
    for shape, number in zip(shapely.make_valid(shapes), numbers):
        found += [(shapely.to_wkb(part), int(number)) for part in woods.polygons(shapely.intersection(shape, clip)) if woods.area_m2(part, north) > 100]
    return tile, found


def write(pieces, prj, out):
    for suffix in ('.shp', '.shx', '.dbf'):                     # of an earlier cut in the same folder: pyshp would go on in them
        Path(out).with_suffix(suffix).unlink(missing_ok=True)
    with shapefile.Writer(out, shapeType=shapefile.POLYGON) as file:
        file.field('kind', 'C', 20)
        for piece, number in pieces:
            piece = shapely.orient_polygons(piece)
            file.poly([woods.to_mercator(shapely.get_coordinates(ring))[::-1].tolist() for ring in (piece.exterior, *piece.interiors)])
            file.record(KINDS[number])
    Path(out).with_suffix('.prj').write_bytes(Path(prj).read_bytes())


def make(survey, mapped, coast, border):
    """[(shape, number of KINDS)]. survey: read_survey(); mapped: (shapes, tags) of OpenStreetMap; coast: its lines"""
    shapes, numbers, planted = survey
    kinds = np.array([NUMBER[get_kind(tags)] for tags in mapped[1]], np.uint8)
    beside = shapely.buffer(shapely.simplify(coast, 50 / M_PER_DEG), BY_THE_SEA_M / M_PER_DEG, quad_segs=2)
    ones = np.ones(len(beside), np.uint8)
    World.shapes = {name: (some, values, shapely.STRtree(some)) for name, some, values in (
        ('survey', shapes, numbers), ('planted', shapes[planted], np.ones(planted.sum(), np.uint8)),
        ('mapped', mapped[0][kinds > 0], kinds[kinds > 0]), ('coast', beside, ones))}
    with multiprocessing.get_context('fork').Pool() as pool:
        done = dict(pool.imap_unordered(do_block, woods.tiles_over(*border.bounds, BLOCK_ZOOM), chunksize=4))
    return [(shapely.from_wkb(piece), number) for tile in sorted(done) for piece, number in done[tile]], kinds


def main(osm, poly, folder, prj, out):
    border, start = woods.read_poly(poly), time.time()
    survey = read_survey(folder)
    mapped = woods.read_export(osm, ['a/natural=wood', 'a/landuse=forest', 'a/landcover=trees', 'a/wetland=mangrove'], 'polygon')
    coast, _ = woods.read_export(osm, ['w/natural=coastline'], 'linestring')
    pieces, kinds = make(survey, mapped, coast, border)
    print('OpenStreetMap says what the trees are in ' + ', '.join(f'{(kinds == NUMBER[kind]).sum()} {kind}' for kind in KINDS[1:] if (kinds == NUMBER[kind]).any()) + f' of {len(kinds)} woods')
    write(pieces, prj, out)
    import foresttypes_report
    total = foresttypes_report.report(survey, pieces)
    print(f'Forest types: {len(pieces)} shapes, {sum(shapely.get_num_coordinates(piece) for piece, _ in pieces)} points, {total:.0f} km², {time.time() - start:.0f} s')
    if total < 15000:
        sys.exit('FAIL far less than usual')


if __name__ == '__main__':
    download(sys.argv[2]) if sys.argv[1] == 'download' else main(*sys.argv[1:])
