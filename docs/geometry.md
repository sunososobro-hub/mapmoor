# 幾何的共用底層（D1，#5）

從 Tin `a126801a` 搬來（街道的檔是 `bbac54ef`），道路（D1）、地形（D2）、建物（D3）共用。

## 對外的函式
型別和單位在 `src/roads.d.ts`。只增不改。座標是圖磚西南角起算的 Mercator 公尺（x 往北、z 往東），`scale` 是一公尺等於幾個。

| 函式 | 做什麼 |
|---|---|
| `createMapObjects({map, scale, ground, hasRoadSurface})` | 地圖上的點（樹、長椅、站牌，轉向最近的路）、線（路、鐵軌、圍籬、牆），和路口要鋪的面 |
| `createRoadSurface({map, scale, materialNumbers})` | 台灣的路面：轉角、路口、標線、分隔島、路緣 |
| `createStreet({map, x, y, scale, ground, scooterColors, houseWidth, lots, roadSurface, shore})` | 路邊的東西：人行道、紅線、水溝蓋、電線桿、號誌、樹、盆栽、機車 |
| `createPowerlines({map, scale})`、`createBanks({map, scale})` | 地圖上的電塔和電線；溪邊的石頭和姑婆芋 |
| `createRoadSpace`、`createMapRoadSpace`、`movePolesOffRoads`、`keepOffRoads` | 車道淨空，東西不站在路上 |
| `createGroundBuilder({rings, materialNumbers, zIndex, ombb})` | 遊戲自己要鋪在地上的面、線、圍籬，切法跟路一樣 |
| `useEarthworks`、`isCellChanged`、`cutInCell` | 鋪地時依整地切開 |
| `getGroundMaterials`、`getPolygonTools`、`isInTaiwan` | 材質代號清單；面的聯集、外擴（Clipper）；在不在台灣 |

- 前五個回傳「一部分圖磚」，用法都一樣：先問 `getRequestedHeightPositions()`，把高度給它的 `callback`，再在 `useEarthworks` 裡叫 `getFeatures()`。
- `map` 是 `createVectorTileReader` 讀出來的圖磚，節點要先轉到上面的座標：`[x, y] = [圖磚邊長 - y, x]`。
- 只收發一般物件和 typed array。`boundingBox` 只有 `min`、`max` 的數字；沒有三角形的那種全是 0。
- `ground` 是 `{materialNumbers, choices}`：每種材質在遊戲裡的編號，和指定給單一物件的材質。
- **正在蓋哪一塊圖磚的整地，只由這裡的 `useEarthworks` 記著**。遊戲自己鋪的地（建物的地面、岸邊）也要經過 `createGroundBuilder` 或 `cutInCell`，不能自己另留一份，不然路和旁邊的地會切得不一樣。
- `getPolygonTools` 用的 Clipper 有 25 KB（gzip）。遊戲要用同樣的東西就跟這裡拿，不要自己再帶一份。

## 內部

| 位置 | 內容 |
|---|---|
| `src/math/` | 向量、包圍盒、`MathUtils`、`SeededRandom`、`OMBB`。只留地圖程式用到的函式（`docs/math.md`） |
| `src/tile3d/features/` | 圖磚裡各種東西的型別、地面的疊放順序 `ZIndexMap` |
| `src/tile3d/builders/` | `Tile3DRing`、`Tile3DMultipolygon`、`utils`、`skeleton` |
| | `RoadBuilder`（一條路的面）、`SurfaceBuilder`（一塊面）、`FenceBuilder`、`GeometryGroundProjector`（把面切到地面格線上） |
| | `Tile3DProjectedGeometryBuilder`：路、面、破碎的邊、圍籬、矮牆，切好鋪在地上 |
| `src/tile3d/tilePart.ts` | 「一部分圖磚」：把幾個 handler 的高度問題併成一次問 |
| `src/tile3d/roadParts.ts` | 對外函式的本體：把下面的組起來，`Vec2` 這類物件不外傳 |
| `src/tile3d/handlers/` | `VectorPolylineHandler`（路、鐵軌、圍籬、牆）、`VectorNodeHandler`（點）、`PowerlineHandler`（電塔和電線）、`BankHandler`（溪邊的石頭和姑婆芋）。`VectorAreaHandler`（各種面和建物）見 `docs/d3.md` |
| `src/tile3d/groundMaterials.ts` | 地面的 45 個材質代號，`chooseGround` 決定一塊地用哪個（規則是 `classifyGround`） |
| `src/tile3d/taiwan/` | `RoadSurfaceHandler`：把一塊圖磚的路面組成一整片（轉角、路口、標線、分隔島、路緣） |
| | `StreetHandler`：路邊的東西。電線桿和電線、人行道和水泥地、紅線、水溝蓋、號誌、路燈、樹、盆栽、雜草、停著的機車 |
| | `townDensity`：這裡算不算市區 |
| | `Grid`、`geometry`、`polygons`（clipper-lib）、`region` |
| | 路面：`roadNetwork`、`roadShape`、`junctionPaint`、`dividers`、`kerbs`、`redLines`、`gutters`、`sidewalks`、`forecourts`、`bayPad` |
| | 站在路邊的東西：`roadSpace`、`keepOffRoads`、`trafficLights`、`roadside`、`streetTrees`、`pots`、`weeds`、`harbourScooters`、`banks`、`orchard`。輸出種類代號和座標，用哪個模型由遊戲決定 |
| `src/tile3d/` | `utils`、`tileGrid`、`typedArrays`、`arrays`（Tin 的 `tile-processing/utils`） |
| `src/road-graph/` | 路網：路怎麼相接、路口的形狀、離某一點最近的路。照 Tin 原檔，一字不改（只有引用的寫法不同） |
| `src/powerline-graph/`、`builders/WireGroupBuilder` | 電線桿怎麼連、電線掛在哪 |
| `src/earthworks/grid.ts` | 地面格線，`tileGrid` 要用；整地的其他程式見 `docs/ground.md` |

## 跟 Tin 原版不同的地方
- `Tile3DInstance` 只留種類和座標。看多遠、分幾級、哪個模型（`Tile3DInstanceLODConfig`、`InstanceStructureSchemas`、`…Far`／`…Mid`／`…Flat`）留在 Tin。
- **地面改用材質代號**（`asphalt_road`、`road_paint` 等，只增不改），跟 `materials.ts` 同一種東西就同名。`addPolygon`、`addPath` 等收 `material`，不收 `textureId`。
  - 遊戲傳入一張 `materialNumbers`（代號 → 編號，做法同建物的 `docs/d3.md`），輸出的 `textureIdBuffer` 仍是編號，畫面端不用改。代號順序和 Tin 的 `ProjectedTextures` 相同。用到的代號沒有編號會直接報錯；沒用到的不管，所以以後加新代號不會弄壞舊的遊戲。
  - 破碎的邊是編號加 `FringeFlag`（128），所以會有破邊的材質，編號要在 127 以內。
- **`TaiwanTownHandler` 拆成兩半**：路邊的東西是這裡的 `StreetHandler`，房子是 `HouseHandler`（`docs/d3.md`）。
  - `StreetHandler` 多收一個設定：`ground`（材質編號和指定表）、`scooterColors`（機車有幾種漆色）、`houseWidth`（零件屋寬）。`lots` 只看位置、朝向和門前寬度。
  - 自動補房子的模式（`makeUpHouses`）在 `HouseHandler`；兩邊都用的 `getDensityMap`、`getBuildingTest`、`TownClasses` 在 `townDensity.ts`。
  - 地面和物件的順序跟原來一樣；只有房子地基的遮罩改排在鋪面的遮罩前或後，由呼叫端決定（`docs/d1/shim/TaiwanTownHandler.ts` 照原順序排）。
- `VectorNodeHandler` 只找一次最近的路並記住：畫路時會把路口的線截短，原本先畫路再問會轉到別的方向。照 Tin 的順序問，結果相同。
- 指定給單一物件的材質（`choices`）每次傳入，不記在模組裡。要先用 `parseGroundChoices` 濾過。
- `GroundSource` 的型別移到 `Tile3DProjectedGeometry.ts`。
- `getTile3DBuffersTransferables` 跟 Tin 的緩衝區綁在一起，留在 Tin。
- `earthworksCutter` 放在 `src/earthworks/`，不在 `builders/`。
- 骨架由遊戲傳入，見下一節。

## 斜屋頂的骨架要由遊戲傳入
骨架由遊戲算，這裡不打包也不安裝任何套件。Tin 用 `@proc-geo/core`（MIT，tin-apocalypse#1115），包在它的 `builders/straightSkeleton.ts`。以前的 `straight-skeleton` 編自 CGAL，那部分是 GPL，不要再用。測試讀存好的答案（`test/fixtures/skeletons.*.json`），`docs/` 的比對用 Tin 的那份（`test/skeletons.mjs` 的 `loadSkeletonBuilder`）。

- 每個會蓋屋頂的 Worker 各設一次：`setSkeletonBuilder(buildSkeleton)`。Tin 的 `buildSkeleton(rings)` 可以直接給，不用先初始化。
- 沒設就跟「骨架算不出來」一樣：印一行錯誤，`getStraightSkeleton()` 回傳 `null`。
- 對外也叫 `setSkeletonBuilder`，見 `docs/d3.md`。

## 比對
`node docs/d1/compare.mjs ../tin-apocalypse`（Tin 要先 `npm ci`）。2026-12-31，Tin `a126801a`：

- 自編數字 20 項，和 Tin `roadScan` 的六塊真實圖磚各 9 項（底面、外框、最內點、點在不在裡面、撒點、骨架、路面和房子的聯集與外擴），全部相同，數字不四捨五入。
- 路網：自編的歪斜街道（53 個路口，含死路、繞一圈的路、原路折返），和同樣六塊圖磚的道路、步道、鐵軌（共 625 個路口）。路口外形、每條路兩端接到哪、截短後的端點、最近的路，全部相同；自編路網每次 2.1 ms，兩邊一樣。
- 街道（Tin `bbac54ef`）：同樣六塊圖磚，每塊 19 項，一個檔一項：分隔島、路面外形和標線、路緣、紅線、水溝蓋、人行道和門前鋪面、號誌、路燈和雜物、行道樹、盆栽、雜草、港邊機車、溪邊、果園、不壓到路，以及路和面切到平地、切到挖過的坡地。全部相同。
- 路面和圍籬：同樣六塊圖磚，每塊 7 項，路切進坡地；每種路、圍籬、牆都各做一次，街道連店門口和港邊的機車一起。全部相同。
- 建立時間相當，差距在量測誤差內（雲端容器，非手機）。加 `--time` 會再量一次。

`node docs/d1/tiles.mjs ../tin-apocalypse`：Tin 的整套流程跑整塊圖磚，再把這裡已有的檔全部換上去跑一次（改過呼叫方式的用 `docs/d1/shim/`）。七塊圖磚（台灣六塊、富士河口湖一塊），平地和坡地各一次，整塊輸出逐位元相同：頂點、貼圖編號、路邊物件、遮罩、整地。建立時間（毫秒，坡地，12 次的中位數）：

| 圖磚 | Tin 原版 | 換上這裡的 |
|---|---|---|
| 斗六 54735/28238 | 2378 | 2314 |
| 斗六 54736/28236 | 3109 | 3190 |
| 中壢 54821/28082 | 1947 | 1948 |
| 蘆洲 54882/28049 | 2136 | 2186 |
| 淡水河邊 54886/28054 | 1465 | 1460 |
| 台北市區 54894/28055 | 3187 | 3159 |
| 富士河口湖 58029/25847 | 545 | 553 |

（這張表是搬建物之前量的；現在這支比對連建物也換上這裡的，新的數字在 `docs/d3.md`。）

加起來 14.77 秒和 14.81 秒，差距在量測誤差內。真手機未測。

`node docs/d1/tiles.mjs <接線前的 Tin> --wired=<接線後的 Tin>`：兩份 Tin 各用自己的 `mapmoor/` 副本跑整塊圖磚，只走對外的函式。同樣七塊、平地和坡地，整塊輸出逐位元相同（2026-12-31，Tin `28f85104`）。建立時間（坡地，12 次的中位數）七塊合計 13.98 秒和 14.06 秒。差最多的是中壢 54821/28082，另外各量 30 次、左右對調再量一次：慢 2% 上下（中位數 1876 對 1914、1891 對 1930 毫秒），比同一邊自己的起伏小。雲端容器量的，真手機未測。

Tin 原有的測試放在 `test/roads/`，內容不改，由 `test/moved.test.ts` 執行。
`test/roads.test.ts` 測對外的函式；`test/fixtures/roads.json` 是三塊真圖磚的答案，在上面整塊圖磚相同之後用 `node test/roadTile.mjs --write` 存下。
`test/roads/publicTypes.ts` 不會執行：手寫的型別跟程式不合時編譯不過。
`test/geometry.test.ts` 用同一份題目，答案是 Tin 原版算的（`--write` 寫進 `test/fixtures/geometry.json`）。
故意改分隔島的樹籬高度、破邊的編號、石板路的貼圖大小，測試都有抓到。

## 接 Tin 時要注意
- 相容層寫在 Tin 的分支 `item/mapmoor-5`：每個舊檔要嘛刪掉，要嘛只剩轉呼叫。
- `docs/d1/shim/` 是公開前的比對用的，跟相容層的寫法不同。

要再搬用到新函式的程式時，把函式補進 `src/math/` 和 `test/geometry.mjs` 的題目，再跑一次比對。
