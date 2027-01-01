# 地形高度與整地（D2，#6）

## 整地

`src/earthworks/` 是從 Tin `a126801a` 的 `src/lib/earthworks`（和 `tile3d/builders/earthworksCutter.ts`）原樣搬來的，只改了引入路徑。Tin 的整地和高度都已經用這裡的程式，那邊只剩相容層（`docs/mapmoor-release.md` 的「整地和高度」）。

公開的函式（型別在 `src/earthworks.d.ts`）：

| 函式 | Tin 原本的名字 |
|---|---|
| `createEarthworks({strips, getNatural, getBump, coast, getDetail})` | `new Earthworks(...)`，順序相同 |
| `createEarthworksMap()`、`getFirstCell` | `EarthworksMap` |
| `createCoast(source)` | `Coast.create` |
| `createBumps`、`getRoadStrips` | 同名 |
| `loadLandHeights(getHeights)`、`loadFineLand(getHeights)` | `LandHeights.load`、`FineLand.load` |
| `getGroundGrid()`、`getCornerWeights` | `grid.ts` 的常數，加上 `Reach`、`IndexSide`、`WallUnit`、`QuayTop`、`BedDepth`、`CoastShare` |

- `getLie` 回傳位元，數字跟 Tin 的 `Lie` 相同。
- `earthworksCutter`（`useEarthworks`、`cutInCell`）由道路那邊公開，見 `docs/geometry.md`。它記著「正在蓋的那一塊」，整個遊戲只能有這裡這一份。

## 高度的抓取與解碼

`src/terrain/` 來自 Tin `src/app/terrain` 裡跟顯示卡無關的檔。`TileAreaLoader`、`tile-source/`（貼圖、水面遮罩）和提示文字 `TerrainNotice` 留在 Tin。公開的函式（型別在 `src/terrain.d.ts`）：

| 函式 | Tin 原本的名字 |
|---|---|
| `createHeightSource({url, fallback, addOwn, cacheName, timeoutMs})` | `OwnElevationFetcher` |
| `createTerrariumSource({endpoint, onError, timeoutMs, retryDelaysMs})` | `TerrariumElevationFetcher` |
| `createHeightLoader(params)`、`createHeightProvider(12, 13, params)` | `TerrainHeightLoader`、`TerrainHeightProvider`，方法相同 |
| `createExtraLand(options)` | `scenery/island.ts`、`islandHeights.ts`、`islandLand.ts` |
| `decodeHeightTile`、`decodeTerrarium` | 解碼本身 |

- 網址全部由呼叫端傳入。抓不到高度時呼叫 `onError`，要顯示什麼由遊戲決定。
- 跟 Tin 原版唯一的行為差別：逾時用的計時器用完會清掉。

### 外加一塊地

`createExtraLand({origin, box, heightUrl, mapFile})`：給它原點（經緯度和自己的座標）、範圍、高度檔、圖磚檔，就能在地圖上多一塊地；程式不認得任何特定的島。

- `addTo` 接 `createHeightSource` 的 `addOwn`；`getMapFile` 接 `createVectorTileSource` 的 `smallMapFile`；`loadFine` 後用 `getLand`、`getFloor` 問細的高度。
- 要不要顯示、廟前的地要不要整平，由遊戲決定。

## 岸邊

`src/tile3d/shore/` 和 `src/tile3d/handlers/ShoreHandler.ts` 來自 Tin `28f85104`（`coastSource` 的線狀防波堤、消波塊、水溝是 `a5050e0b`），規則一字不改，只有貼圖編號改成傳入。公開的函式（型別在 `src/shore.d.ts`）：

| 函式 | Tin 原本的名字 |
|---|---|
| `getShoreOnTile`、`moveShore` | 同名（`coastSource`）：這塊圖磚有哪些水、港池、港區、防波堤，和沒有牆的線狀防波堤、突堤（`barriers`） |
| `getBarrierTypes()` | `BarrierTypes`：跟鄰居圖磚要 `barriers` 時用的種類名 |
| `createTileCoast({map, own, around, getNatural, scale})` | `coastSource` 的 `getCoast`；結果就是 `createCoast` 的物件 |
| `layQuays({map, scale})` | 同名：港區換成水泥、柏油或石頭地 |
| `createWaterFlow({own, loadAround, getHeights, scale})` | `WaterFlow.create`：水往哪流、多陡 |
| `createShoreGround({map, flow, scale, materialNumbers})` | `ShoreHandler`：溪、岸、河心的面 |
| `createDitches({lines, flow, scale, materialNumbers})`、`isDitchGround({ground, materialNumbers})` | `DitchHandler`、`isDitchGround`：水泥水溝（#43 判成 `ditch` 的線） |
| `digDitches({lines, flow, scale, materialNumbers, sizes})` | 沒有舊名（tin-apocalypse#1156）：同一批水溝的立體版，近看用。見下面「水溝的立體版」 |
| `getQuayWalls`、`getQuayFittings` | 同名：岸壁和路緣、繫船柱和輪胎 |
| `levelSea`、`extendSeaToWalls` | `levelSea`、`reachWalls`：海面拉平、水延伸到岸壁後面。直接改傳入的陣列 |
| `getWaterMap`、`readWaterMap`、`readWallWater` | 同名：哪裡看得到水 |
| `stackArmour(input, rules)` | 同名（`breakwaterArmour`）：防波堤外海側的消波塊，每顆的位置、方向、大小 |
| `stampArmour(map, pieces, tileSize)` | 同名（`armourMap`）：消波塊蓋到的水格標成「牆下的水」，直接改水圖 |
| `getShoreMarks()` | `SeaLevelFlag`、`StripeMark`、`WaterCells`、`DitchFlag`、`TrenchFlag`、`TrenchMark`、`PipeDepth` 七個數字，shader 要對得上 |

- **材質**：遊戲傳入 `water`、`shore`、`concrete` 的編號（給整張地面的表也可以）。用到的代號沒有編號會直接報錯並寫出是哪個。
- **順序**：`getShoreOnTile` → `layQuays` → `createTileCoast` → 整地 → 在 `useEarthworks` 裡取 `createShoreGround` 的面 → `levelSea` → `stackArmour` → `getWaterMap` → `stampArmour` → `extendSeaToWalls`。
- **水溝**：判成水溝的線不要給 `createShoreGround`，它的面也不要給 `levelSea`（水溝一路貼著地面）；`getWaterMap` 要給。
- **水溝的立體版**（`digDitches`，`src/tile3d/shore/ditches.ts`）：地面網格最細 2.4 公尺，挖不出 1.2 公尺的溝，所以地形高度不動，改成讓地面開洞。
  - `concrete`：內壁、溝底、溝緣、兩端的端牆，像圍牆一樣站在地上（高度從地面算，往下是負的）。整塊圖磚的溝先用 Clipper 併成一個外框再長出來，所以轉彎斜接、分岔相通、並排共用溝緣。離開圖磚的那一端不做端牆，其他端牆有涵管口。`others` 給天然的溪：溝在溪岸外（`bank`）收頭，剩下那截照平的畫。
  - `ground`：溝底的水面，V 是 `trench`。`opening`：地形不能畫的範圍（三角形的 x、z），邊緣藏在溝緣底下。`cutGround(projected)`：把草地、空地這些先畫的面在溝口剪掉；橫過去的路後畫，不剪。
  - 遠看沒有立體的，要跟 `createDitches` 一起用：遠處畫平的那條，地形開了洞的地方不畫它。
  - 挖溝出錯時只少掉這塊圖磚的立體水溝（回傳空的、主控台留 `mapmoor: ditches of a tile left flat`），圖磚其他東西照常出來；沒給材質編號仍然丟錯。整條都在水裡的溝曾讓整塊圖磚載不進來（tin-apocalypse#1234）。
  - 找過現成的：沒有能沿線生出溝、又管接頭和圖磚接縫的套件；外框的偏移和合併用已經在用的 Clipper（Boost 授權）。
- 外框是一般物件；沒有頂點的面（溪整條在圖磚外）外框是 `null`。遊戲要當成「空的」，不能當成原點上的一個點，不然整塊圖磚的外框會被拉到原點。
- **消波塊**（#52）：全台同一套規則，不寫地點，數字全由 `rules` 傳入；參數照 Tin 原樣，不是一個物件。堤形是 `getShoreOnTile` 的 `breakwaters`（有牆的面）和 `barriers`（轉成 `mounds`）。相鄰圖磚各算各的，接縫不重複也不漏。用哪個模型、多大、線狀堤沒標寬度時多寬、陸地高過堤頂就不放，都由遊戲決定（Tin 的 `armourOnTile.ts`）。
- `stampArmour` 要在 `getWaterMap` 給了 `isBelowWall` 時才有用；只標水格，陸地和堤頂不變。

## 遊戲接上時要注意

- `cacheName` 是玩家瀏覽器裡的快取名，換名字會讓玩家重抓。Tin 傳 `tiecuo-map`。
- 程式一載入就要用的常數（格子大小、碼頭高度），那時 mapmoor 還沒載完：遊戲自己留一份，用測試跟 `getGroundGrid()` 比對。外加一塊地的座標換算也一樣。
- 遊戲從第一格就會問高度：載完前先照「還沒有高度」回答，載完再換成 `createHeightProvider` 的物件。
- `MapmoorNeeds` 要列出用到的函式；主執行緒和 Worker 都會用到整地。先換版（`release.mjs`）再接。

## 比對

`NODE_USE_ENV_PROXY=1 node docs/d2/compare.mjs ../tin-before ../tin-apocalypse`：用搬走前、後的兩份 Tin 各蓋整塊圖磚，比對全部輸出、地面高度（每塊 101×101 點）、遠近兩級高度檔，必須逐位元相同。

2026-12-31，9 塊（台北101、綠島南寮漁港、中壢、高雄港、基隆港、阿里山、淡水河口、富士河口湖、自製島碼頭）全部相同：
- 只換程式：Tin `a126801a`、build `efab14e77a716cfc`。
- 接上之後：Tin `347a677b` → 接線的 `67be92ca`，build `20674311b24e106b`。
- 故意把碼頭調高 1 公釐，5 塊有岸壁的都會報不同。

- 圖磚全部是真的。高度檔也是真的，但**自己的高度檔沒有資料的地方（綠島、富士山、海面）要靠 Terrain Tiles**，做這次比對的環境連不到，兩邊改用同一張假圖。真圖由 CI 的 `online` 每次驗：`test/online.mjs` 用真的 Chromium 抓富士山、綠島和海面的真圖，跟 Tin 搬走前的程式（`a126801a`）逐像素比，再看高度合不合理。2026-12-31：富士山頂 3753 m、富士機位 872 m、綠島火燒山 177 m、南寮漁港 9 m、海面 0 m，全部相同。
- 讀 PNG 的那一步另外在真的 Chromium 測（`test/terrain.browser.mjs`），每個像素都要對。
- 屋頂骨架只能在瀏覽器跑，兩邊都略過。
- 建一塊的時間（9 塊各 5 次合計，不含下載，雲端容器、非手機）：舊 40.9 秒、新 40.4 秒，在誤差內。
- `dist/mapmoor.js` 變成約 139 KB（gzip 47 KB）。

### 岸邊

2026-12-31，Tin `28f85104` 和它的相容層分支 `item/mapmoor-6-shore`：
- 同一支 `compare.mjs`，多加了新竹南寮漁港、烏石港、愛河口、日月潭、關渡，共 14 塊，整塊輸出、地面高度、高度檔全部逐位元相同。建造時間（各 5 次合計）舊 53.8 秒、新 53.8 秒，在誤差內。雲端容器量的，真手機未測。
- `node docs/d2/shore.mjs ../tin-apocalypse`：自編的港口、高雄港、綠島南寮漁港、淡水河口、蘆洲河邊，從地圖到水面的 12 個步驟逐步比，全部相同。答案存在 `test/fixtures/shore.json`，`npm test` 不用 Tin 也會比。
- 故意改壞 27 處（岸寬、流向、碼頭寬、路緣高 1 公釐、輪胎高 1 公釐、海面、水的範圍等），都有抓到。
- Tin 原有的測試搬到 `test/shore/`，題目不改。
- 2027-01-01 之後（tin-apocalypse#1207）：背後是山、不挖碼頭的地方，地面從牆頂高度接上去，不再從水底開始。`shore.json` 裡有山的三塊（高雄港、綠島南寮漁港、安平外堤）因此換了答案，只差地面、海面和牆邊；其他四塊沒變。

### 消波塊、線狀堤、水溝

2026-12-31，Tin `a5050e0b` 和同一條相容層分支：
- `compare.mjs` 多加安平外堤、烏石線狀堤、烏石突堤、台北港北堤、豐原（水溝），共 19 塊；綠島南寮漁港那塊也有水溝和 453 顆消波塊，整塊輸出（含消波塊和水圖的碰撞格）、地面高度、高度檔全部逐位元相同。建造時間（各 5 次合計）舊 57.8 秒、新 57.6 秒，在誤差內。雲端容器量的，真手機未測。
- `shore.mjs` 多了安平外堤、烏石線狀堤兩個地點，和消波塊、碰撞格、水溝等步驟，7 個地點全部相同。原本 4 塊真圖磚的舊答案一個都沒變。
- 故意改壞 30 處（堆的寬度和高度、港內側、突堤兩側、接縫的格子、只標水格、沒縫、水溝牆高 1 公釐等），都有抓到；其中一處（圖磚邊緣繞到下一排）是補了測試才抓到。
- Tin 的 `breakwaterArmour.test.ts` 搬到 `test/shore/`，題目不改；碰撞格另寫只看水圖位元的測試，遊戲的水規則留在 Tin 測。

### 接上 Tin

2027-01-01，Tin `ca72022f` → 接線的 `c276b33a`（tin-apocalypse#1179），build `28dc4266a1d14a79`：
- `compare.mjs` 打開步道橋，多加碧潭，共 20 塊，全部逐位元相同。併進之後的 `dev`、換 build `b202a1791434fabb` 再比一次，也全部相同。
- 建造時間（各 5 次合計）舊 69.3 秒、新 68.1 秒。雲端容器量的，真手機未測。
- Tin 那邊只留貼圖編號、消波塊的模型和數值、組裝順序。近海礫石（tin-apocalypse#780 的 `shoreGravel.ts`）是搬遷期間新加的規則，還在 Tin，鋪地用這裡的 `createGroundBuilder`。
