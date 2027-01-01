"""Temporary (#141): downloads the forest type map of the Ministry of Agriculture, says what is in it, keeps it in shots/ (artifact of the run). Goes before the merge."""
import hashlib, json, os, subprocess, sys, time, urllib.request, zipfile
LIST = 'https://data.moa.gov.tw/api/FileToJson.ashx?DataId=E31&DataTable=OpenDataList'
AGENT = {'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'}


def get(url, path):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=120) as answer, open(path, 'wb') as out:
                print('PROBE', url, answer.status, dict(answer.headers))
                while part := answer.read(1 << 20):
                    out.write(part)
            return
        except Exception as error:
            print('PROBE', type(error).__name__, error, flush=True)
            time.sleep(10)
    sys.exit(0)


os.makedirs('shots', exist_ok=True)
get(LIST, 'list.json')
entry = json.load(open('list.json'))[0]
start = time.time()
get(entry['FileUrl'], 'shots/e31.bin')
data = open('shots/e31.bin', 'rb').read()
print('PROBE size', len(data), 'sha256', hashlib.sha256(data).hexdigest(), 'head', data[:16], f'{time.time() - start:.0f} s')
if zipfile.is_zipfile('shots/e31.bin'):
    for info in zipfile.ZipFile('shots/e31.bin').infolist():
        name = info.filename
        if not info.flag_bits & 0x800:
            name = name.encode('cp437').decode('cp950', 'replace')
        print('PROBE file', info.file_size, info.compress_size, name)
