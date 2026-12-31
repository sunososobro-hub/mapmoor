# 幾何的共用底層（D1，#5）

從 Tin `a126801a` 搬來（街道的檔是 `bbac54ef`），道路（D1）、地形（D2）、建物（D3）共用。都是內部程式，還沒有對外公開的名字；`dist/mapmoor.js` 只因 `src/math/` 補了函式多約 4.6 KB（gzip 約 2 KB），輸出不變。

| 位置 | 內容 |
|---|---|
| `src/math/` | 向量、包圍盒、`MathUtils`、`SeededRandom`、`OMBB`。只留地圖程式用到的函式（`docs/math.md`） |
| `src/tile3d/features/` | 圖磚裡各種東西的型別、地面的疊放順序 `ZIndexMap` |
| `src/tile3d/builders/` | `Tile3DRing`、`Tile3DMultipolygon`、`utils`、`skeleton` |
| | `RoadBuilder`（一條路的面）、`SurfaceBuilder`（一塊面）、`FenceBuilder`、`GeometryGroundProjector`（把面切到地面格線上） |
| | `Tile3DProjectedGeometryBuilder`：路、面、破碎的邊、圍籬、矮牆，切好鋪在地上 |
| `src/tile3d/handlers/` | `VectorPolylineHandler`（路、鐵軌、圍籬、牆）、`BankHandler`（溪邊的石頭和姑婆芋）。`VectorAreaHandler`（各種面和建物）見 `docs/d3.md` |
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
- 指定給單一物件的材質（`choices`）每次傳入，不記在模組裡。要先用 `parseGroundChoices` 濾過。
- `GroundSource` 的型別移到 `Tile3DProjectedGeometry.ts`。
- `getTile3DBuffersTransferables` 跟 Tin 的緩衝區綁在一起，留在 Tin。
- `earthworksCutter` 放在 `src/earthworks/`，不在 `builders/`。
- 骨架由遊戲傳入，見下一節。

## 斜屋頂的骨架要由遊戲傳入
骨架由遊戲算，這裡不打包也不安裝任何套件。Tin 用 `@proc-geo/core`（MIT，tin-apocalypse#1115），包在它的 `builders/straightSkeleton.ts`。以前的 `straight-skeleton` 編自 CGAL，那部分是 GPL，不要再用。測試讀存好的答案（`test/fixtures/skeletons.*.json`），`docs/` 的比對用 Tin 的那份（`test/skeletons.mjs` 的 `loadSkeletonBuilder`）。

- 每個會蓋屋頂的 Worker 各設一次：`setSkeletonBuilder(buildSkeleton)`。Tin 的 `buildSkeleton(rings)` 可以直接給，不用先初始化。
- 沒設就跟「骨架算不出來」一樣：印一行錯誤，`getStraightSkeleton()` 回傳 `null`。
- 對外要用什麼名字，由 #7 公開建物時決定。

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

Tin 原有的測試放在 `test/roads/`，內容不改，由 `test/moved.test.ts` 執行。
`test/geometry.test.ts` 用同一份題目，答案是 Tin 原版算的（`--write` 寫進 `test/fixtures/geometry.json`）。
故意改分隔島的樹籬高度、破邊的編號、石板路的貼圖大小，測試都有抓到。

## 接 Tin 時要注意
- `earthworksCutter` 有「目前這塊圖磚的整地」這個狀態。`useEarthworks` 和建造地面的程式要用同一份：Tin 那份不能跟這裡的混用，不然路不會切進山坡。
- `docs/d1/shim/` 就是相容層的樣子：舊的呼叫方式（貼圖編號）轉成代號。

要再搬用到新函式的程式時，把函式補進 `src/math/` 和 `test/geometry.mjs` 的題目，再跑一次比對。
