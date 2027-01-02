#!/usr/bin/env python3
"""How light the ground of every harbour of Taiwan is, seen from above: writes src/tones/harbours.ts (docs/tones.md). Run once, not on a schedule.

  pip install numpy rasterio shapely pyproj requests pmtiles mapbox-vector-tile
  python3 tools/tones/harbours.py map.pmtiles [cells.json]      cells.json keeps what was measured; if it is there, nothing is measured again

map.pmtiles: the live cut (`file` of https://map.jovenven.com/v/map.json). The pictures: Sentinel-2 L2A, https://earth-search.aws.element84.com/v1
One number for a square of 0.001 degrees: the median of the clean pixels in it, each of them the median of some clear days."""
import collections, gzip, json, math, os, sys
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
import mapbox_vector_tile, numpy as np, pyproj, rasterio, requests
from pmtiles.reader import MmapSource
from pmtiles.tile import deserialize_directory, deserialize_header, tileid_to_zxy
from rasterio.features import rasterize
from shapely import make_valid, transform
from shapely.geometry import box, shape
from shapely.ops import unary_union

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='1', GDAL_HTTP_TIMEOUT='60')
Zoom = 16
Days, LeastDays = 5, 3
Cell = .001                     # degrees
LeastPixels = 6                 # of 10 m in a cell
Beside = 45                     # metres of land beside a basin that are its quay too
Meter = 1 / 111320              # degrees
South, West, Row = 21.5, 117.5, 5000   # as src/tones.ts counts the cells
source = None


def open_map(path):
    global source
    source = MmapSource(open(path, 'rb'))


def entries(path):
    read = MmapSource(open(path, 'rb')); head = deserialize_header(read(0, 127))

    def walk(at, length):
        for e in deserialize_directory(read(at, length)):
            if e.run_length == 0:
                yield from walk(head['leaf_directory_offset'] + e.offset, e.length)
            else:
                yield (*tileid_to_zxy(e.tile_id), e.offset + head['tile_data_offset'], e.length)
    return [e for e in walk(head['root_offset'], head['root_length']) if e[0] == Zoom]


def unpack(entry):
    data = source(*entry[3:])
    return gzip.decompress(data) if data[:2] == b'\x1f\x8b' else data


def has_harbour(entry):
    data = unpack(entry)
    return (entry[1], entry[2]) if b'harbourLand' in data or b'harbourBasin' in data else None


def read_areas(entry):
    _, x, y, *_ = entry; size = 2 ** Zoom; areas = []
    for layer in mapbox_vector_tile.decode(unpack(entry), default_options={'y_coord_down': True}).values():
        wide = layer['extent']
        for f in layer['features']:
            kind = f['properties'].get('type')
            if kind in ('harbourLand', 'harbourBasin', 'building', 'water') and 'Polygon' in f['geometry']['type']:
                area = transform(make_valid(shape(f['geometry'])).intersection(box(0, 0, wide, wide)), lambda c: np.column_stack([
                    (x + c[:, 0] / wide) / size * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + c[:, 1] / wide) / size))))]))
                if not area.is_empty:
                    areas.append((kind, area))
    return areas


def find_ground(path):
    """Ground of harbours by tenths of a degree, and all the buildings"""
    tiles = entries(path)
    with Pool(initializer=open_map, initargs=(path,)) as pool:
        near = {(x + i, y + j) for x, y in filter(None, pool.imap_unordered(has_harbour, tiles, 500)) for i in (-1, 0, 1) for j in (-1, 0, 1)}
        kinds = collections.defaultdict(list)
        for areas in pool.imap_unordered(read_areas, [e for e in tiles if (e[1], e[2]) in near], 20):
            for kind, area in areas:
                kinds[kind].append(area)
    basins = kinds['harbourBasin']
    ground = unary_union([*[a.buffer(2 * Meter) for a in kinds['harbourLand']],
                          unary_union([a.buffer(Beside * Meter) for a in basins]).difference(unary_union([a.buffer(0) for a in basins + kinds['water']]))])
    places = collections.defaultdict(list)
    for part in ground.geoms:
        if part.geom_type == 'Polygon':
            middle = part.representative_point(); places[round(middle.y, 1), round(middle.x, 1)].append(part)
    return places, kinds['building']


def find_days(bounds):
    for clouds in (5, 12, 30):
        found = requests.post('https://earth-search.aws.element84.com/v1/search', timeout=60, json={
            'collections': ['sentinel-2-l2a'], 'bbox': list(bounds), 'query': {'eo:cloud_cover': {'lt': clouds}}, 'limit': 60,
            'sortby': [{'field': 'properties.datetime', 'direction': 'desc'}], 'datetime': '2025-01-01T00:00:00Z/2026-12-31T00:00:00Z'}).json()['features']
        days = {}
        for f in found:
            if shape(f['geometry']).contains(box(*bounds)) and f['properties'].get('earthsearch:boa_offset_applied'):
                days.setdefault(f['properties']['datetime'][:10], f)
        if len(days) >= LeastDays:
            break
    days = list(days.values())
    return days[::max(1, len(days) // Days)][:Days]   # spread over the year


def read_band(day, band, bounds):
    for attempt in range(4):
        try:
            with rasterio.open(day['assets'][band]['href']) as d:
                w = d.window(*pyproj.Transformer.from_crs(4326, d.crs, always_xy=True).transform_bounds(*bounds)).round_offsets().round_lengths()
                return d.read(1, window=w).astype('f4') / 1e4, d.window_transform(w), d.crs
        except rasterio.RasterioIOError:
            if attempt == 3:
                raise


def measure(parts, buildings):
    ground = unary_union(parts); west, south, east, north = ground.bounds; bounds = (west - .001, south - .001, east + .001, north + .001)
    stack, first = [], None
    for day in find_days(bounds):
        bands = [read_band(day, b, bounds) for b in ('red', 'green', 'blue', 'nir')]
        first = first or bands[0]
        if bands[0][2] == first[2] and bands[0][0].shape == first[0].shape and (bands[0][0] == 0).mean() < .02:
            stack.append(np.stack([b[0] for b in bands]))
    if len(stack) < LeastDays:
        return {}
    red, green, blue, nir = np.median(np.stack(stack), 0); _, place, crs = first
    there = pyproj.Transformer.from_crs(4326, crs, always_xy=True); back = pyproj.Transformer.from_crs(crs, 4326, always_xy=True)
    flat = lambda area: transform(area, lambda c: np.column_stack(there.transform(c[:, 0], c[:, 1])))
    lay = lambda areas, touched: rasterize([(a, 1) for a in areas], out_shape=red.shape, transform=place, all_touched=touched) == 1 if areas else np.zeros(red.shape, bool)
    # never a pixel that touches the sea, nor a house, nor what is green or a blue roof
    water = ((green - nir) / (green + nir + 1e-6) > .08) | (nir < .06); wet = water.copy()
    for step in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        wet |= np.roll(water, step, (0, 1))
    clean = lay([flat(ground)], False) & ~lay([flat(b).buffer(4) for b in buildings if b.intersects(box(*bounds))], True) & ~wet \
        & ((nir - red) / (nir + red + 1e-6) < .18) & (blue < red * 1.12) & (red < green * 1.35) & (red > .06) & (red < .7)
    rows, columns = np.nonzero(clean); cells = collections.defaultdict(list)
    if not len(rows):
        return {}
    for r, c, lon, lat in zip(rows, columns, *back.transform(*map(np.atleast_1d, rasterio.transform.xy(place, rows, columns)))):
        cells[math.floor((lat - South) / Cell) * Row + math.floor((lon - West) / Cell)].append((red[r, c] + green[r, c] + blue[r, c]) / 3)
    return {cell: float(np.median(v)) for cell, v in cells.items() if len(v) >= LeastPixels}


def write(cells):
    """Cells from the south-west on: how many to go on from the last one (7 bits a byte, the lowest first), then a byte, 100 as light as the usual harbour"""
    import base64
    usual = float(np.median(list(cells.values()))); out = bytearray(); last = -1
    for cell, light in sorted(cells.items()):
        step, last = cell - last, cell
        while step > 127:
            out.append(step & 127 | 128); step >>= 7
        out += bytes([step, max(1, min(255, round(light / usual * 100)))])
    with open(os.path.join(os.path.dirname(__file__), '../../src/tones/harbours.ts'), 'w') as f:
        f.write('// Written by tools/tones/harbours.py (docs/tones.md), do not edit. Contains modified Copernicus Sentinel data 2025-2026, processed by ESA;\n'
                '// where the harbours are: (c) OpenStreetMap contributors, ODbL\n'
                f"// {len(cells)} cells; the usual one sends back {usual:.3f} of the light\nexport const HarbourCells = '{base64.b64encode(out).decode()}';\n")
    print(len(cells), 'cells', len(out), 'bytes, usual', round(usual, 3))


if __name__ == '__main__':
    path, kept = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None
    if kept and os.path.exists(kept):
        cells = {int(k): v for k, v in json.load(open(kept)).items()}
    else:
        places, buildings = find_ground(path); cells = {}
        with ThreadPoolExecutor(6) as threads:
            for (lat, lon), found in zip(sorted(places), threads.map(lambda key: measure(places[key], buildings), sorted(places))):
                print(lat, lon, len(found), flush=True); cells.update(found)
        if kept:
            json.dump(cells, open(kept, 'w'))
    write(cells)
