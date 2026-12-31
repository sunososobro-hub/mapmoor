"""python3 tools/map/point_test.py : when point.py moves a pointer and when it does not. Nothing here goes online."""
import json, os
import point

os.environ.pop('GITHUB_STEP_SUMMARY', None)


def cut(digit):
    return {'file': f't/{digit * 40}.pmtiles', 'area': 'taiwan', 'timestamp': '2026-12-30T21:21:26Z'}


OLD, TESTED, OTHER = cut('1'), cut('2'), cut('3')
QUIET = 'name: map\non:\n  pull_request:       # no push any more\n  workflow_dispatch:\nconcurrency: x\n'
ITSELF = 'name: map\non:\n  push:\n    branches: [main]\n  workflow_dispatch:\nconcurrency: x\n'


def run(what, new, before=OLD, tin=QUIET, runs=()):
    """What the pointers are after it, and why it stopped"""
    store = {'map': OLD, 'map-test': TESTED}
    os.environ.update(BEFORE=json.dumps(before), GH_TOKEN='x')

    def get(url, headers=None):
        if '/runs?' in url:
            return json.dumps({'workflow_runs': [{'event': e} for e, status in runs if url.endswith('=' + status)]})
        return tin if 'contents/' in url else json.dumps(store[url.split('/v/')[1].removesuffix('.json')])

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


moves('map-test', 'test', OTHER, tin=ITSELF)
moves('map', 'live', TESTED)
moves('map', 'live', TESTED, runs=[('pull_request', 'queued')])
moves('map', 'back', OTHER, tin=ITSELF, runs=[('push', 'queued')])        # the way back is always open
stays('不是測試指標', 'live', OTHER)
stays('變了', 'live', TESTED, before=OTHER)
stays('變了', 'back', OTHER, before=TESTED)
stays('自己換版', 'live', TESTED, tin=ITSELF)
stays('自己換版', 'live', TESTED, tin=ITSELF.replace('push:\n    branches: [main]', 'schedule: [{cron: "0 0 * * *"}]'))
stays('自己換版', 'live', TESTED, tin='something else')
for status in point.UNFINISHED:
    stays('沒跑完', 'live', TESTED, runs=[('workflow_dispatch', status)])

assert point.parse(json.dumps(OLD)) == OLD
for wrong in ['', 'x', '[]', '{}', json.dumps({**OLD, 'more': 1}), json.dumps({**OLD, 'area': 'fuji'}), json.dumps({**OLD, 'file': 'v/map.json'}), json.dumps({**OLD, 'file': OLD['file'] + '\n'}), json.dumps({**OLD, 'timestamp': 1})]:
    try:
        point.parse(wrong)
    except SystemExit:
        continue
    raise AssertionError(wrong)
print('ok')
