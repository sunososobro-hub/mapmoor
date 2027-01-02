# 圖磚讀取與 OSM 標籤解析（C1，#4）

`src/vector/` 是從 Tin `e055b13a` 的 `src/lib/tile-processing/vector` 原樣搬來的，只改了下面幾處。Tin 還沒接上。

## 公開的函式（型別在 `src/vector.d.ts`）
- `createVectorTileSource({endpoint, index, smallMapFile, cacheName, timeoutMs, retryDelayMs})` → `{fetchVectorTile, getOwnMapInfo}`
- `createVectorTileReader(fetchTile)` → `{getCollection, getFeaturesOfTypes}`
- `createOverpassReader(url)`、`createMapboxReader(template)`
- `createKeptSource(url, cacheName)`、`readVectorTileLayers`、`decodeVectorTile`、`convertCommandsToPolygon`、`getBuildingParams`、`getAreaQualifiers`

## 跟 Tin 原版不同的地方
- 網址、檔名、瀏覽器快取名稱由呼叫端傳入。**Tin 要傳 `cacheName: 'tiecuo-map'`**，不然玩家已下載的圖磚會重抓。
- 哪些圖磚在小檔（富士山、自製島）由 `smallMapFile` 決定；範圍和檔名留在 Tin（`fuji.ts`、`scenery/island.ts` 不搬）。
- 顏色表照 streets.gl 原表放在 `src/vector/colors.json`。
- 路面表用 `materials.ts`（#3 已搬）。
- `CombinedVectorFeatureProvider` 沒搬：只是轉呼叫，吃的是 Tin 的參數型別。
- Overpass、Mapbox 兩條路照搬；要不要拿掉另外決定。
- `src/vector/` 沿用原專案的非嚴格型別設定（`src/vector/tsconfig.json`）。
- 數學只複製用到的函式，放在 `src/math/`（`docs/math.md`）。

## 接線時補的
- 線狀防波堤、突堤、靠海海堤（`seaBarrier`，照 tin-apocalypse#1081）：另放在 `seaBarriers`，沒有就沒有這個欄位。
- 新匯出：`decodeVectorTileLayers`、`vectorTileTagTypes`、`convertCommandsToPoints`、`convertCommandsToLineString`。

## 路名、人行道和要說才讀的圖層（#155）
圖磚裡有什麼，看 [`map-tools.md`](map-tools.md)「2027-01 補的標籤」。舊圖磚沒有時，下面的欄位都不存在。

- **路**：`descriptor` 多 `name`、`ref`（車道、步道、自行車道的線本身；從車道長出來的人行道、自行車道沒有），車道再多 `sidewalkLeft`、`sidewalkRight`：`yes`、`no`（明講沒有）、`separate`（另外畫成一條線），**沒有這一欄就是沒標**。只標一邊有（`sidewalk=left`）時另一邊是 `no`；`sidewalk=yes` 沒說哪一邊，當成沒標。
- **其他圖層要說才讀**：`createVectorTileReader(fetchTile, {extras: ['gates', 'retainingWalls']})`。結果放在同名的欄位，不會混進 `nodes`、`polylines`、`areas`，所以不會被畫出來。沒說的連解都不解，輸出跟以前相同。
- 只要其中一種，用 `getFeaturesOfTypes(x, y, zoom, [type])` 最省，不必開 `extras`。旅宿在第 14 級，這樣讀：`getFeaturesOfTypes(x, y, 14, ['lodging'])`。

| `extras` | 圖磚的 `type` | 是什麼 | `descriptor` |
|---|---|---|---|
| `landUses` | `landUse` | 面 | `landUse` |
| `parks` | `park` | 面 | — |
| `worship` | `placeOfWorship` | 面或點 | `religion`、`name` |
| `lodgings` | `lodging` | 點 | `tourism`、`name`、`nameEn`、`brand`、`brandEn`、`operator` |
| `crossings` | `crossing` | 點 | `crossing`、`crossingMarkings` |
| `gates` | `gate` | 點 | `barrier` |
| `retainingWalls` | `retainingWall` | 線 | `height`，沒標就沒有，不補預設高度 |

`worship`、`parks` 怎麼用看 [`temples-and-parks.md`](temples-and-parks.md)。

要再加一種：`profile.py` 加圖層，`src/vector/extraLayers.ts` 加一行，型別寫在 `src/vector.d.ts` 和 `features/extras.ts`。

## 比對
`node docs/c1/compare.mjs ../tin-apocalypse`（要連得到圖磚；走代理時前面加 `NODE_USE_ENV_PROXY=1`）。
2026-12-31，Tin `e055b13a`，build `ffc091e7bcea24eb`，台灣 6 塊、富士山一帶 3 塊：解析結果全部相同；
解析時間（下載只做一次，每塊 30 次合計）舊 1006 ms、新 442 ms（雲端容器，非手機）。
`dist/mapmoor.js` 變成約 106 KB（gzip 34 KB）。

## 接 Tin 時要注意
- 特徵裡的 `ombb`、`poi` 是 mapmoor 自己的點物件，只有 `x`／`y`（`z`）；不要對它用 `instanceof` 或 Tin 類別的實例方法。
- 列舉值（`OSMReferenceType`、`VectorAreaRingType`）Tin 保留原檔，數字相同。
- `PBFTagTypesMap`（`Minimap` 在用）由 `decodeVectorTile` 預設帶入。
- 要在 `MapmoorNeeds` 加用到的函式；主執行緒（小地圖、選落點、水面）也要等載入完才能呼叫。
- 先換版（`release.mjs`）再接，`mapmoorOnline.test.ts` 才會綠。

橋（tin-apocalypse#686）：`bridge` 層的線放在 `VectorFeatureCollection.bridges`（`descriptor.type` 為 `bridge`，有 `bridgeLayer`、`width`；圖磚有 `bridge:structure` 時另有 `bridgeStructure`，值照 OSM，例如 `suspension`，tin-apocalypse#1160），不進 `polylines`，沒有橋時沒有這個欄位。
