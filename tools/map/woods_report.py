"""What woods.py added, for the log of a cut: how far WorldCover can be trusted, and a few places of every kind (docs/woods.md)"""
import numpy as np, rasterio.features, shapely

import woods

PLACES = {           # name: latitude, longitude of the middle of 2 x 2 km
    '山 台7乙': (24.8500, 121.3463), '山 北宜公路': (24.8550, 121.7900), '山 合歡山': (24.1400, 121.2800), '山 石棹茶園': (23.4780, 120.6950),
    '山 坪林茶園': (24.9350, 121.7100), '山 太平山': (24.4900, 121.5300), '山 南橫埡口': (23.2600, 120.9500), '山 谷關': (24.2000, 121.0000),
    '山 擎天崗草原': (25.1670, 121.5750), '山 梨山果園': (24.2550, 121.2500), '山 凍頂茶園': (23.7500, 120.7500), '山 壽卡': (22.2450, 120.8300),
    '平地 西螺': (23.7900, 120.4600), '平地 後壁': (23.3700, 120.3600), '平地 美濃': (22.9000, 120.5400), '平地 池上': (23.1000, 121.2200), '平地 三星': (24.6700, 121.6700),
    '都市 台北大安': (25.0300, 121.5400), '都市 台中': (24.1500, 120.6700), '都市 高雄': (22.6200, 120.3100), '離島 綠島': (22.6600, 121.4900),
}
CLASSES = {10: '樹', 20: '灌木', 30: '草', 40: '田', 50: '建物', 60: '裸地', 80: '水', 90: '濕地', 95: '紅樹林'}
KINDS = {            # what people drew, to see what WorldCover calls it
    '樹林': woods.is_wood,
    '茶園': lambda t: 'tea' in (t.get('crop'), t.get('produce'), t.get('trees'), t.get('plant')) or t.get('trees') == 'tea_plants',
    '果園': lambda t: t.get('landuse') == 'orchard', '農田': lambda t: t.get('landuse') == 'farmland',
    '墓地': lambda t: t.get('landuse') == 'cemetery' or t.get('amenity') == 'grave_yard',
    '草地': lambda t: t.get('landuse') in ('grass', 'meadow') or t.get('natural') == 'grassland', '灌木': lambda t: t.get('natural') in ('scrub', 'heath'),
    '高爾夫球場': lambda t: t.get('leisure') == 'golf_course', '公園': lambda t: t.get('leisure') == 'park', '採石場': lambda t: t.get('landuse') == 'quarry',
}
SAMPLE, LEAST_M2 = 400, 5000


def shares(classes, inside):
    counts = np.bincount(classes[inside], minlength=101)
    return counts, max(1, counts.sum())


def report(world, shapes, tags, pieces):
    print('\n### 人畫的地，WorldCover 說是什麼（% 面積）')
    choose = np.random.default_rng(1)
    for name, fits in KINDS.items():
        at = np.array([i for i, t in enumerate(tags) if fits(t)], dtype=int)
        at = at[woods.area_m2(shapes[at], 24) >= LEAST_M2] if len(at) else at
        total = np.zeros(101, np.int64)
        for i in choose.permutation(at)[:SAMPLE]:
            shape = shapes[i]
            if shapely.length(shape) > 1:              # a whole mountain range says no more than a hill, and takes long
                continue
            classes, transform = woods.read_cover(world.cover, *shape.bounds)
            total += shares(classes, rasterio.features.rasterize([shape], classes.shape, transform=transform).astype(bool))[0]
        print(f'{name}：{len(at)} 塊；' + '、'.join(f'{CLASSES[c]} {100 * total[c] / max(1, total.sum()):.0f}' for c in CLASSES if total[c] * 100 > total.sum()))

    print('\n### 抽樣的地方，2 × 2 公里（% 面積）')
    print('| 地方 | 圖上樹林 | 圖上其他用地 | 補的 | 補完的樹林 | WorldCover 的樹 | 沒標又不是樹 | 是樹但沒補 |\n|---|---|---|---|---|---|---|---|')
    pieces = np.array(pieces, dtype=object)
    tree = shapely.STRtree(pieces)
    for name, (lat, lon) in PLACES.items():
        high, wide = 1000 / woods.M_PER_DEG, 1000 / woods.M_PER_DEG / np.cos(np.radians(lat))
        box = (lon - wide, lat - high, lon + wide, lat + high)
        classes, transform = woods.read_cover(world.cover, *box)
        whole = shapely.box(*box)

        def paint(some):
            return rasterio.features.rasterize(some, classes.shape, transform=transform).astype(bool) if len(some) else np.zeros(classes.shape, bool)
        here = paint([whole])
        mapped, other = (paint(world.shapes[key][0][world.shapes[key][1].query(whole, predicate='intersects')]) for key in ('woods', 'ground'))
        added = paint(pieces[tree.query(whole, predicate='intersects')])
        is_tree = classes == woods.TREES
        percent = [100 * (cells & here).sum() / here.sum() for cells in
                   (mapped, other & ~mapped, added, added | mapped, is_tree, ~is_tree & ~mapped & ~other & ~added, is_tree & ~mapped & ~other & ~added)]
        print(f'| {name} | ' + ' | '.join(f'{value:.0f}' for value in percent) + ' |')
