"""python3 tools/map/point_test.py : when point.py moves a pointer and when it does not. Nothing here goes online."""
import json, os
import point

os.environ.pop('GITHUB_STEP_SUMMARY', None)


def cut(digit):
    return {'file': f't/{digit * 40}.pmtiles', 'area': 'taiwan', 'timestamp': '2026-12-30T21:21:26Z'}


OLD, TESTED, OTHER = cut('1'), cut('2'), cut('3')


def run(what, new, before=OLD):
    """What the pointers are after it, and why it stopped"""
    store = {'map': OLD, 'map-test': TESTED}
    os.environ['BEFORE'] = json.dumps(before)

    def get(url):
        return json.dumps(store[url.split('/v/')[1].removesuffix('.json')])

    def call(method, path, body):
        assert method == 'PUT'
        store[path.removeprefix('v/').removesuffix('.json')] = json.loads(body)
    point.get, point.call = get, call
    try:
        point.move(what, new)
        return store, ''
    except SystemExit as e:
        return store, str(e)


def moves(name, *args, **more):
    store, why = run(*args, **more)
    assert not why, why
    assert store == {'map': OLD, 'map-test': TESTED, name: args[1]}, store


def stays(why, *args, **more):
    store, said = run(*args, **more)
    assert why in said, said
    assert store == {'map': OLD, 'map-test': TESTED}, store


moves('map-test', 'test', OTHER)
moves('map', 'live', TESTED)
moves('map', 'back', OTHER)               # the way back does not ask for a test
stays('不是測試指標', 'live', OTHER)
stays('變了', 'live', TESTED, before=OTHER)
stays('變了', 'back', OTHER, before=TESTED)

assert point.parse(json.dumps(OLD)) == OLD
for wrong in ['', 'x', '[]', '{}', json.dumps({**OLD, 'more': 1}), json.dumps({**OLD, 'area': 'fuji'}), json.dumps({**OLD, 'file': 'v/map.json'}), json.dumps({**OLD, 'file': OLD['file'] + '\n'}), json.dumps({**OLD, 'timestamp': 1})]:
    try:
        point.parse(wrong)
    except SystemExit:
        continue
    raise AssertionError(wrong)
print('ok')
