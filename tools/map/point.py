"""Move a pointer to a cut that is in R2 already (.github/workflows/map.yml, docs/map-tools.md). Reads POINTER, all of the new pointer.
  look   says what is live and what is asked for, writes nothing
  test   v/map-test.json, which no game reads
  live   v/map.json, the map players get: only the cut that v/map-test.json names
  back   v/map.json, to an older cut
live and back also read BEFORE, what was live when they were asked for: when it is another by now they stop."""
import json, os, re, sys, time, urllib.request
from upload import AGENT, URL, call

PUBLIC = os.environ.get('MAP_PUBLIC', 'https://map.jovenven.com')       # what players read; may be a minute behind
SHAPE = {'file': r't/[0-9a-f]{40}\.pmtiles', 'area': r'taiwan', 'timestamp': r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ'}
WAIT_S, STEP_S = 180, 5


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': AGENT}), timeout=60).read().decode()


def pointer(name, base=URL):
    return json.loads(get(f'{base}/v/{name}.json'))


def parse(text):
    try:
        new = json.loads(text)
    except ValueError:
        sys.exit('FAIL the pointer is not JSON')
    if not isinstance(new, dict) or new.keys() != SHAPE.keys() or not all(isinstance(new[k], str) and re.fullmatch(SHAPE[k], new[k]) for k in SHAPE):
        sys.exit('FAIL the pointer is not {"file": "t/….pmtiles", "area": "taiwan", "timestamp": "…Z"}')
    return new


def say(text):
    print(text, flush=True)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as f:
            f.write(text + '\n\n')


def look(point, new):
    live = pointer('map')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
        f.write(f'live={json.dumps(live)}\n')
    say(f'現在線上：`{json.dumps(live)}`')
    say(f'要把{"測試指標" if point == "test" else "**線上**"}換成：`{json.dumps(new)}`')
    if point != 'test':
        say('核准後玩家約 1 分鐘內會讀到新的指標。要換回來：手動跑 `map`，`point` 選 `back`，`pointer` 貼上面「現在線上」那一段。')


def move(point, new):
    name = 'map-test' if point == 'test' else 'map'
    old = pointer(name)
    if point != 'test':
        if old != json.loads(os.environ['BEFORE']):
            sys.exit(f'FAIL 沒有換：線上指標在等核准時變了，現在是 {json.dumps(old)}')
        if point == 'live' and new != pointer('map-test'):
            sys.exit('FAIL 沒有換：要上線的不是測試指標指的那一份')
    say(f'`v/{name}.json` 換之前（退回時貼這段）：`{json.dumps(old)}`')
    start = time.time()
    call('PUT', f'v/{name}.json', json.dumps(new).encode())
    if pointer(name) != new:
        sys.exit(f'FAIL v/{name}.json 讀回來不是剛寫的')
    stored = time.time() - start
    while pointer(name, PUBLIC) != new:
        if time.time() - start > WAIT_S:
            sys.exit(f'FAIL v/{name}.json 已經換了，但 {WAIT_S} 秒後公開網址還是舊的')
        time.sleep(STEP_S)
    say(f'`v/{name}.json` 換之後：`{json.dumps(new)}`。寫入加讀回 {stored:.1f} 秒，公開網址 {time.time() - start:.0f} 秒後是新的')


if __name__ == '__main__':
    what, asked = sys.argv[1], parse(os.environ['POINTER'])
    if what == 'look':
        look(os.environ['POINT'], asked)
    elif what in ('test', 'live', 'back'):
        move(what, asked)
    else:
        sys.exit('FAIL look, test, live or back')
