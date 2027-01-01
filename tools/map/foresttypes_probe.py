"""Temporary (#141): downloads the forest type map of the Ministry of Agriculture and says what is in it. Goes before the merge."""
import concurrent.futures, hashlib, json, os, re, subprocess, sys, time, urllib.request, zipfile
LIST = 'https://data.moa.gov.tw/api/FileToJson.ashx?DataId=E31&DataTable=OpenDataList'
AGENT = {'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'}
START = time.time()


def say(*what):
    print('PROBE', f'{time.time() - START:.0f}s', *what, flush=True)


def ask(url, **headers):
    return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT | headers), timeout=90)


url = json.load(ask(LIST))[0]['FileUrl']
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
with zipfile.ZipFile('e31.bin') as pack:
    for info in pack.infolist():
        name = info.filename if info.flag_bits & 0x800 else info.filename.encode('cp437').decode('cp950', 'replace')
        say('file', info.file_size, info.compress_size, name)
        if not info.is_dir():
            open('e31/' + os.path.basename(name), 'wb').write(pack.read(info))
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', '--break-system-packages', 'pyogrio', 'shapely', 'numpy'], check=True)
import glob, numpy as np, pyogrio, shapely
for path in glob.glob('e31/*.prj') + glob.glob('e31/*.cpg') + glob.glob('e31/*.txt') + glob.glob('e31/*.xml'):
    say(path, open(path, 'rb').read(1500))
for path in glob.glob('e31/*.shp') + glob.glob('e31/*.gpkg') + glob.glob('e31/*.kml'):
    info = pyogrio.read_info(path)
    say(path, {k: str(v)[:600] for k, v in info.items()})
    meta, _, shapes, fields = pyogrio.raw.read(path)
    shapes = shapely.from_wkb(shapes)
    say('rows', len(shapes), 'points', shapely.get_num_coordinates(shapes).sum(), 'bounds', shapely.total_bounds(shapes), 'invalid', (~shapely.is_valid(shapes)).sum())
    area = shapely.area(shapes) / 1e6
    for name, values in zip(meta['fields'], fields):
        kinds, at = np.unique(np.array([str(v) for v in values]), return_inverse=True)
        sums = np.bincount(at, area)
        say('field', name, len(kinds), [(k, round(s, 1), int((at == i).sum())) for i, (k, s) in enumerate(zip(kinds, sums))][:40])
say('done')
