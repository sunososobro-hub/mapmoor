"""Temporary (#141): downloads the forest type map of the Ministry of Agriculture and says what is in it. Goes before the merge."""
import concurrent.futures, glob, hashlib, json, os, re, shutil, subprocess, sys, time, urllib.request, zipfile
if '--ready' not in sys.argv:             # what pip installs is only seen by a Python started afterwards
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', '--break-system-packages', 'pyogrio', 'shapely', 'numpy', 'pyproj'], check=True)
    os.execv(sys.executable, [sys.executable, '-u', __file__, '--ready', *sys.argv[1:]])
LIST = 'https://data.moa.gov.tw/api/FileToJson.ashx?DataId=E31&DataTable=OpenDataList'
AGENT = {'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'}
START = time.time()


def say(*what):
    print('PROBE', f'{time.time() - START:.0f}s', *what, flush=True)


def ask(url, **headers):
    return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT | headers), timeout=90)


LOCAL = os.environ.get('PROBE_FILE')
url = LOCAL or json.load(ask(LIST))[0]['FileUrl']
if LOCAL:
    shutil.copy(LOCAL, 'e31.bin')
else:
    with ask(url, Range='bytes=0-99') as answer:
        say(answer.status, dict(answer.headers))
        ranged = answer.status == 206
        total = int(re.search(r'/(\d+)', answer.headers.get('Content-Range', '/0'))[1]) or int(answer.headers.get('Content-Length') or 0)


    def part(span):
        for attempt in range(4):
            try:
                with ask(url, Range=f'bytes={span[0]}-{span[1]}') as answer:
                    return answer.read()
            except Exception as error:
                say(span, type(error).__name__, error)
                time.sleep(5)
        raise SystemExit('FAIL')


    if ranged:
        step = 8 << 20
        with concurrent.futures.ThreadPoolExecutor(4) as pool, open('e31.bin', 'wb') as out:
            for i, data in enumerate(pool.map(part, [(at, min(total, at + step) - 1) for at in range(0, total, step)])):
                out.write(data)
                if i % 5 == 0:
                    say('part', i, 'of', total // step)
    else:
        with ask(url) as answer, open('e31.bin', 'wb') as out:
            n = 0
            while data := answer.read(1 << 20):
                out.write(data)
                n += 1
                if n % 20 == 0:
                    say(n, 'MB')
say('size', os.path.getsize('e31.bin'), 'sha256', hashlib.sha256(open('e31.bin', 'rb').read()).hexdigest(), open('e31.bin', 'rb').read(16))
if not zipfile.is_zipfile('e31.bin'):
    sys.exit('no zip')
os.makedirs('e31', exist_ok=True)


def readable(info):
    try:
        return info.filename if info.flag_bits & 0x800 else info.filename.encode('cp437').decode('cp950')
    except UnicodeError:
        return info.filename


with zipfile.ZipFile('e31.bin') as pack:
    for info in pack.infolist():
        name = readable(info)
        say('file', info.file_size, info.compress_size, name)
        if not info.is_dir() and info.file_size < 4 << 30:
            with pack.open(info) as from_, open('e31/' + os.path.basename(name), 'wb') as to:
                shutil.copyfileobj(from_, to, 1 << 22)
import numpy as np, pyogrio, shapely, pyproj
PLACES = {'台7乙': (24.84278, 121.33326), '竹山 竹林': (23.69, 120.73), '雪見': (24.43, 121.02), '武陵 松': (24.36, 121.31), '棲蘭 檜木': (24.53, 121.40), '阿里山': (23.51, 120.81),
          '合歡山 冷杉': (24.14, 121.28), '大雪山 鐵杉': (24.26, 121.03), '塔塔加': (23.49, 120.89), '淡水 紅樹林': (25.155, 121.453), '四草 紅樹林': (23.02, 120.13), '東石 紅樹林': (23.45, 120.16),
          '觀音 海岸林': (25.06, 121.10), '知本 海岸': (22.69, 121.04), '溪頭': (23.67, 120.80), '大安溪 火炎山 松': (24.37, 120.73), '墾丁': (21.96, 120.81), '太平山': (24.49, 121.53), '陽明山': (25.17, 121.55), '關子嶺': (23.33, 120.50)}
for path in sorted(glob.glob('e31/*')):
    end = path.rsplit('.', 1)[-1].lower()
    if end in ('prj', 'cpg', 'txt', 'xml', 'csv'):
        say(path, open(path, 'rb').read(2500))
    if end not in ('shp', 'gpkg', 'kml', 'geojson', 'json', 'gml'):
        continue
    try:
        say(path, {k: str(v)[:900] for k, v in pyogrio.read_info(path).items()})
        meta, _, shapes, fields = pyogrio.raw.read(path)
        shapes = shapely.from_wkb(shapes)
        say('rows', len(shapes), 'points', shapely.get_num_coordinates(shapes).sum(), 'parts', shapely.get_num_geometries(shapes).sum(), 'bounds', shapely.total_bounds(shapes))
        area = shapely.area(shapes) / 1e6
        say('first', [[str(f[i]) for f in fields] for i in range(min(3, len(shapes)))])
        for name, values in zip(meta['fields'], fields):
            kinds, at = np.unique(np.array([str(v) for v in values]), return_inverse=True)
            sums = np.bincount(at, area)
            say('field', name, len(kinds), [(str(k), round(float(s), 1), int((at == i).sum())) for i, (k, s) in enumerate(zip(kinds, sums))][:45])
        parts, of = shapely.get_parts(shapes, return_index=True)
        tree = shapely.STRtree(parts)
        to = pyproj.Transformer.from_crs(4326, meta['crs'] or 3826, always_xy=True)
        for name, (lat, lon) in PLACES.items():
            box = shapely.Point(*to.transform(lon, lat)).buffer(1000)
            found = {}
            for i in tree.query(box, predicate='intersects'):
                try:
                    found.setdefault(tuple(str(f[of[i]]) for f in fields)[:4], []).append(shapely.area(shapely.intersection(shapely.make_valid(parts[i]), box)))
                except Exception as error:
                    say(name, error)
            say('place', name, sorted(((k, round(100 * sum(v) / box.area)) for k, v in found.items()), key=lambda x: -x[1])[:6])
    except Exception as error:
        say(path, type(error).__name__, error)
say('done')
