"""Does the writer (worker.js) give .github/workflows/map.yml its rights and no more? Writes nothing: the pointers it sends name a
file that does not exist, so even a writer that is too generous turns them down (400 and not 403)."""
import json, sys, urllib.error, urllib.request
from upload import AGENT, URL, token

NOWHERE = json.dumps({'file': f't/{"0" * 40}.pmtiles'}).encode()
ALLOWED, REFUSED = 400, 403


def ask(method, path, body, authorization):
    headers = {'User-Agent': AGENT, 'Content-Type': 'application/octet-stream', **authorization}
    try:
        return urllib.request.urlopen(urllib.request.Request(f'{URL}/{path}', data=body, method=method, headers=headers), timeout=60).status
    except urllib.error.HTTPError as e:
        return e.code


def pointer(name):
    request = urllib.request.Request(f'{URL}/v/{name}.json', headers={'User-Agent': AGENT})
    return urllib.request.urlopen(request, timeout=60).read()


def main():
    before, own, wrong = pointer('map'), {'Authorization': 'Bearer ' + token()}, 0
    print('v/map.json', before.decode())
    for what, expected, *request in [
        ('store a file', ALLOWED, 'POST', 'nothing', b'', own),           # a name the writer does not take
        ('move the test pointer', ALLOWED, 'PUT', 'v/map-test.json', NOWHERE, own),
        ('move the live pointer', REFUSED, 'PUT', 'v/map.json', NOWHERE, own),
        ('move the test pointer without a token', REFUSED, 'PUT', 'v/map-test.json', NOWHERE, {}),
    ]:
        status = ask(*request)
        wrong += status != expected
        print('ok  ' if status == expected else 'FAIL', what, status)
    if pointer('map') != before:
        sys.exit('FAIL v/map.json is not what it was')
    sys.exit(1 if wrong else 0)


main()
