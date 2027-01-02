"""Where a city painted red and yellow lines along its roads, from its own open data, as shapefiles for the layer kerbPaint (#175; run by cut.sh).
The rules, the codes and the credit each city needs: docs/kerb-paint.md
  python3 tools/map/kerbpaint.py download kerbpaint/
  python3 tools/map/kerbpaint.py taiwan-latest.osm.pbf kerbpaint/ water/water_polygons.prj kerblines.shp kerbareas.shp     needs osmium-tool; pip: woods-needs.txt
Another city: one more line in SOURCES, and its credit. Only shapes and the code of the line are ever read: such files name people."""
import hashlib, sys, time, urllib.request, zipfile
from pathlib import Path
from typing import NamedTuple

import numpy as np, shapely, shapefile

import woods

RED, YELLOW = 'redLine', 'yellowLine'           # the types src/kerbPaint.ts knows


class Source(NamedTuple):
    name: str
    url: str                # a zip with one shapefile of lines
    sha256: str             # of the file the codes were checked with: another one has to be looked at first
    field: str              # says what kind of line it is
    codes: dict             # its values -> type; lines of any other value are left out and counted
    area: str               # ISO3166-2 of the boundary in OpenStreetMap: inside of it, where there is no line, none is painted
    least_km: float         # fewer than that and something is wrong


SOURCES = (
    Source('taipei', 'https://data.taipei/api/dataset/a9c282c5-3a43-41ed-badc-f9c1bdf1cc34/resource/48d59dbf-7056-42e2-94b1-41f41169b886/download',
           '033e39b32b81502f5009fd92348f21e57c60d92bf5df686ba2347197456e758a', 'patype', {'01': RED, '02': YELLOW}, 'TW-TPE', 1800),
)

SAME_M = 0.5                # lines of one kind nearer to each other than that are one, drawn twice
ALONG_M = 2                 # from that length on the one runs along the other, and does not just cross it
JOIN_M = 0.5                # ends nearer than that meet
LEAST_M = 0.5               # what is left of a line and shorter goes
SIMPLE_M = 0.05


def download(folder):
    for source in SOURCES:
        into, packed = Path(folder) / source.name, Path(folder) / f'{source.name}.zip'
        if into.exists():
            continue
        into.mkdir(parents=True)
        for wait in (5, 20, 60, 0):
            try:
                with urllib.request.urlopen(urllib.request.Request(source.url, headers={'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'}), timeout=90) as answer:
                    packed.write_bytes(answer.read())
                break
            except OSError as error:
                if not wait:
                    into.rmdir()
                    raise
                print(f'again in {wait} s: {error}', flush=True)
                time.sleep(wait)
        digest = hashlib.sha256(packed.read_bytes()).hexdigest()
        if digest != source.sha256:
            into.rmdir()
            sys.exit(f'FAIL {source.name} is another file than the one its codes were checked with (docs/kerb-paint.md): sha256 {digest}')
        with zipfile.ZipFile(packed) as pack:
            for info in pack.infolist():
                if Path(info.filename).suffix.lower() in ('.shp', '.shx', '.dbf', '.prj', '.cpg'):
                    (into / f'lines{Path(info.filename).suffix.lower()}').write_bytes(pack.read(info))
        packed.unlink()
        print(f'Kerb paint of {source.name}: sha256 {digest}')


def read_lines(path, source):
    """(lines in meters, their types, how many of which other code) — nothing but these two columns leaves the file"""
    import pyogrio.raw
    meta, _, shapes, (codes,) = pyogrio.raw.read(path, columns=[source.field], force_2d=True)
    shapes, codes = shapely.from_wkb(shapes), np.array([str(code or '').strip() for code in codes], dtype=object)
    known = np.isin(codes, list(source.codes))
    others = {code: int((codes == code).sum()) for code in sorted(set(codes[~known]))}
    parts, which = shapely.get_parts(shapes[known], return_index=True)
    kinds = np.array([source.codes[code] for code in codes[known]], dtype=object)[which]
    some = shapely.length(parts) > 0
    return meta['crs'], parts[some], kinds[some], others


def drop_doubles(lines):
    """Without the stretches that run on top of a longer one"""
    lines = lines[np.argsort(-shapely.length(lines), kind='stable')]
    strips = shapely.buffer(lines, SAME_M, cap_style='flat', join_style='mitre')
    tree, kept = shapely.STRtree(strips), []
    for i, line in enumerate(lines):
        over = [j for j in tree.query(line, predicate='intersects') if j < i]
        if over:
            # one that only meets the other, or crosses it, stays whole
            on = [part for part in shapely.get_parts(shapely.line_merge(shapely.intersection(line, shapely.union_all(strips[over])))) if shapely.length(part) >= ALONG_M]
            rest = shapely.difference(line, shapely.buffer(shapely.union_all(on), 0.01, cap_style='flat')) if on else line
            if shapely.covers(shapely.union_all(strips[over]), line):
                continue
        else:
            rest, on = line, []
        kept += [part for part in shapely.get_parts(rest) if shapely.length(part) >= (LEAST_M if on else 0.05)]
    return np.array(kept, dtype=object)


def join(lines):
    """One line where just two ends meet"""
    points = [shapely.get_coordinates(line) for line in lines]
    ends = shapely.points([p for line in points for p in (line[0], line[-1])])
    pairs = shapely.STRtree(ends).query(ends, predicate='dwithin', distance=JOIN_M)
    near = [[] for _ in ends]
    for a, b in pairs.T:
        if a != b:
            near[a].append(b)
    for a, others in enumerate(near):
        if len(others) == 1 and a < others[0] and near[others[0]] == [a] and a // 2 != others[0] // 2:
            b = others[0]
            middle = (shapely.get_coordinates(ends[a])[0] + shapely.get_coordinates(ends[b])[0]) / 2
            for end in (a, b):
                points[end // 2][-1 if end % 2 else 0] = middle
    return shapely.get_parts(shapely.line_merge(shapely.multilinestrings([shapely.linestrings(line) for line in points])))


def tidy(lines, kinds):
    """[(line, type)] with nothing twice"""
    found = []
    for kind in (RED, YELLOW):
        own = lines[kinds == kind]
        if len(own):
            merged = shapely.simplify(join(drop_doubles(own)), SIMPLE_M)
            found += [(line, kind) for line in merged if shapely.length(line) >= LEAST_M]
    return found


def write(lines, areas, prj, lines_out, areas_out):
    """lines, areas: in degrees"""
    for out in (lines_out, areas_out):
        for suffix in ('.shp', '.shx', '.dbf'):                 # of an earlier cut in the same folder: pyshp would go on in them
            Path(out).with_suffix(suffix).unlink(missing_ok=True)
        Path(out).with_suffix('.prj').write_bytes(Path(prj).read_bytes())
    with shapefile.Writer(lines_out, shapeType=shapefile.POLYLINE) as file:
        file.field('kind', 'C', 12)
        for line, kind in lines:
            file.line([woods.to_mercator(shapely.get_coordinates(line)).tolist()])
            file.record(kind)
    with shapefile.Writer(areas_out, shapeType=shapefile.POLYGON) as file:
        file.field('name', 'C', 20)
        for area, name in areas:
            for piece in woods.polygons(area):
                piece = shapely.orient_polygons(piece)
                file.poly([woods.to_mercator(shapely.get_coordinates(ring))[::-1].tolist() for ring in (piece.exterior, *piece.interiors)])
                file.record(name)


def get_area(osm, code):
    shapes, _ = woods.read_export(osm, [f'r/ISO3166-2={code}'], 'polygon')
    if not len(shapes):
        sys.exit(f'FAIL OpenStreetMap has no boundary with ISO3166-2={code}')
    return shapely.union_all(shapely.make_valid(shapes))


def main(osm, folder, prj, lines_out, areas_out):
    import pyproj
    lines, areas = [], []
    for source in SOURCES:
        start = time.time()
        crs, shapes, kinds, others = read_lines(next((Path(folder) / source.name).glob('*.shp')), source)
        before, found = shapely.length(shapes).sum() / 1000, tidy(shapes, kinds)
        km = {kind: sum(shapely.length(line) for line, k in found if k == kind) / 1000 for kind in (RED, YELLOW)}
        print(f'Kerb paint of {source.name}: {len(shapes)} lines of {before:.0f} km -> {len(found)} of ' + ', '.join(f'{v:.0f} km {k}' for k, v in km.items()) +
              f'; codes left out: {others}; {time.time() - start:.0f} s')
        if sum(km.values()) < source.least_km:
            sys.exit('FAIL far less than usual')
        to = pyproj.Transformer.from_crs(crs, 4326, always_xy=True)
        lines += [(shapely.transform(line, lambda p: np.column_stack(to.transform(p[:, 0], p[:, 1]))), kind) for line, kind in found]
        areas.append((get_area(osm, source.area), source.name))
    write(lines, areas, prj, lines_out, areas_out)


if __name__ == '__main__':
    download(sys.argv[2]) if sys.argv[1] == 'download' else main(*sys.argv[1:])
