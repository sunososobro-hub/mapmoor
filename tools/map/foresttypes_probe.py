"""Temporary (#141): can GitHub Actions reach the forest type map of the Ministry of Agriculture, and what is in it? Reads only. Goes before the merge."""
import json, sys, time, urllib.request
LIST = 'https://data.moa.gov.tw/api/FileToJson.ashx?DataId=E31&DataTable=OpenDataList'


def get(url, most=None, method='GET'):
    request = urllib.request.Request(url, method=method, headers={'User-Agent': 'mapmoor map tools (github.com/sunososobro-hub/mapmoor)'})
    with urllib.request.urlopen(request, timeout=60) as answer:
        return answer.status, dict(answer.headers), answer.read(most) if most else answer.read()


for url in (LIST, 'https://data.gov.tw/dataset/57873', 'https://data.gov.tw/api/v2/rest/dataset/57873'):
    for attempt in range(3):
        try:
            status, headers, body = get(url, 200000)
            print('PROBE', url, status, headers.get('Content-Type'), len(body))
            if 'json' in url.lower() or 'api' in url:
                print('PROBE BODY', body[:6000].decode('utf-8', 'replace'))
            break
        except Exception as error:
            print('PROBE', url, type(error).__name__, error)
            time.sleep(5)
