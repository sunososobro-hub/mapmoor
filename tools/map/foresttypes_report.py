"""What foresttypes.py made, for the log of a cut: how much there is of every type, and what the survey says in some places (docs/forest-types.md)"""
import numpy as np, shapely

import foresttypes as types, woods

PLACES = {           # name: latitude, longitude of the middle of 600 x 600 m
    '台 7 乙': (24.84278, 121.33326), '竹山 竹林': (23.6900, 120.7300), '溪頭': (23.6700, 120.7950), '關子嶺 竹林': (23.3300, 120.5050), '阿里山': (23.5150, 120.8100),
    '棲蘭 檜木': (24.5300, 121.4000), '太平山': (24.4950, 121.5300), '觀霧': (24.5050, 121.1150), '火炎山 松': (24.3750, 120.7300), '武陵': (24.3700, 121.3100),
    '大雪山': (24.2500, 121.0100), '塔塔加': (23.4870, 120.8900), '合歡山': (24.1450, 121.2800), '南湖大山': (24.3700, 121.4300), '玉山 圓峰': (23.4550, 120.9500),
    '淡水 紅樹林': (25.1570, 121.4530), '東石 紅樹林': (23.4500, 120.1600), '四草 紅樹林': (23.0250, 120.1350), '觀音 海岸': (25.0550, 121.1000), '台中港 海岸': (24.3000, 120.5500),
    '花蓮 七星潭': (24.0300, 121.6350), '墾丁': (21.9600, 120.8150), '陽明山': (25.1700, 121.5500), '壽卡': (22.2450, 120.8300), '日月潭': (23.8500, 120.9100),
}


def shares(shapes, numbers, box):
    at = shapely.STRtree(shapes).query(box, predicate='intersects')
    areas = shapely.area(shapely.intersection(shapely.make_valid(shapes[at]), box)) / shapely.area(box) * 100
    found = {types.KINDS[number]: areas[numbers[at] == number].sum() for number in np.unique(numbers[at])}
    return '、'.join(f'{kind} {share:.0f}' for kind, share in sorted(found.items(), key=lambda entry: -entry[1]) if share >= 0.5) or '—'


def report(survey, pieces):
    shapes, numbers = np.array([shape for shape, _ in pieces], dtype=object), np.array([number for _, number in pieces])
    areas = np.array([woods.area_m2(s, s.centroid.y) for s in shapes]) / 1e6
    before = np.array([woods.area_m2(s, 23.8) for s in survey[0]]) / 1e6
    print('\n### 林型（平方公里）\n| 型 | 調查 | 切出來 |\n|---|---|---|')
    for number, kind in enumerate(types.KINDS[1:], 1):
        print(f'| {kind} | {before[survey[1] == number].sum():.0f} | {areas[numbers == number].sum():.0f} |')
    print('\n### 抽樣的地方，600 × 600 公尺（% 面積）\n| 地方 | 調查 | 切出來 |\n|---|---|---|')
    for name, (lat, lon) in PLACES.items():
        high, wide = 300 / woods.M_PER_DEG, 300 / woods.M_PER_DEG / np.cos(np.radians(lat))
        box = shapely.box(lon - wide, lat - high, lon + wide, lat + high)
        print(f'| {name} {lat},{lon} | {shares(survey[0], survey[1], box)} | {shares(shapes, numbers, box)} |')
    return areas.sum()
