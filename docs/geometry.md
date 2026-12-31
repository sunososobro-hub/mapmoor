# 幾何的共用底層（D1，#5）

從 Tin `a126801a` 搬來（街道的檔是 `bbac54ef`），道路（D1）、地形（D2）、建物（D3）共用。都是內部程式，還沒有對外公開的名字；`dist/mapmoor.js` 只因 `src/math/` 補了函式多約 4.6 KB（gzip 約 2 KB），輸出不變。

| 位置 | 內容 |
|---|---|
| `src/math/` | 向量、包圍盒、`MathUtils`、`SeededRandom`、`OMBB`。只留地圖程式用到的函式（`docs/math.md`） |
| `src/tile3d/features/` | 圖磚裡各種東西的型別、地面的疊放順序 `ZIndexMap` |
| `src/tile3d/builders/` | `Tile3DRing`、`Tile3DMultipolygon`、`utils`、`skeleton` |
| | `RoadBuilder`（一條路的面）、`SurfaceBuilder`（一塊面）、`FenceBuilder`、`GeometryGroundProjector`（把面切到地面格線上） |
| `src/tile3d/taiwan/` | `Grid`、`geometry`、`polygons`（clipper-lib）、`region` |
| | 路面：`roadNetwork`、`roadShape`、`junctionPaint`、`dividers`、`kerbs`、`redLines`、`gutters`、`sidewalks`、`forecourts`、`bayPad` |
| | 站在路邊的東西：`roadSpace`、`keepOffRoads`、`trafficLights`、`roadside`、`streetTrees`、`pots`、`weeds`、`harbourScooters`、`banks`、`orchard`。輸出種類代號和座標，用哪個模型由遊戲決定 |
| `src/tile3d/` | `utils`、`tileGrid`、`typedArrays`、`arrays`（Tin 的 `tile-processing/utils`） |
| `src/road-graph/` | 路網：路怎麼相接、路口的形狀、離某一點最近的路。照 Tin 原檔，一字不改（只有引用的寫法不同） |
| `src/earthworks/grid.ts` | 地面格線，`tileGrid` 要用；整地的其他程式見 `docs/ground.md` |

## 跟 Tin 原版不同的地方
- `Tile3DInstance` 只留種類和座標。看多遠、分幾級、哪個模型（`Tile3DInstanceLODConfig`、`InstanceStructureSchemas`、`…Far`／`…Mid`／`…Flat`）留在 Tin。
- `GroundSource` 的型別移到 `Tile3DProjectedGeometry.ts`；`groundMaterials.ts` 有貼圖編號，不搬。
- `getTile3DBuffersTransferables` 跟 Tin 的緩衝區綁在一起，留在 Tin。
- `earthworksCutter` 放在 `src/earthworks/`，不在 `builders/`。
- 骨架由遊戲傳入，見下一節。

## 斜屋頂的骨架要由遊戲傳入
`straight-skeleton` 這個套件是 1 MB 的 WebAssembly，編自 CGAL；CGAL 的 straight skeleton 是 GPL。所以不打包進 `dist`，這裡也不安裝。測試讀存好的答案（`test/fixtures/skeletons.*.json`），`docs/` 的比對用 Tin 裝的那份（`test/skeletons.mjs` 的 `loadSkeletonPackage`）。

- 每個會蓋屋頂的 Worker 各設一次：`setSkeletonBuilder(rings => SkeletonBuilder.buildFromPolygon(rings))`，在套件的 `init()` 之後。
- 沒設就跟「骨架算不出來」一樣：印一行錯誤，`getStraightSkeleton()` 回傳 `null`。
- 對外要用什麼名字，由 #7 公開建物時決定。

## 比對
`node docs/d1/compare.mjs ../tin-apocalypse`（Tin 要先 `npm ci`）。2026-12-31，Tin `a126801a`：

- 自編數字 20 項，和 Tin `roadScan` 的六塊真實圖磚各 9 項（底面、外框、最內點、點在不在裡面、撒點、骨架、路面和房子的聯集與外擴），全部相同，數字不四捨五入。
- 路網：自編的歪斜街道（53 個路口，含死路、繞一圈的路、原路折返），和同樣六塊圖磚的道路、步道、鐵軌（共 625 個路口）。路口外形、每條路兩端接到哪、截短後的端點、最近的路，全部相同；自編路網每次 2.1 ms，兩邊一樣。
- 街道（Tin `bbac54ef`）：同樣六塊圖磚，每塊 19 項，一個檔一項：分隔島、路面外形和標線、路緣、紅線、水溝蓋、人行道和門前鋪面、號誌、路燈和雜物、行道樹、盆栽、雜草、港邊機車、溪邊、果園、不壓到路，以及路和面切到平地、切到挖過的坡地。全部相同。
- 建立時間相當，差距在量測誤差內（雲端容器，非手機）。

Tin 原有的測試放在 `test/roads/`，內容不改，由 `test/roads.test.ts` 執行。
`test/geometry.test.ts` 用同一份題目，答案是 Tin 原版算的（`--write` 寫進 `test/fixtures/geometry.json`）。
要再搬用到新函式的程式時，把函式補進 `src/math/` 和 `test/geometry.mjs` 的題目，再跑一次比對。
