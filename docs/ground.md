# 地形高度與整地（D2，#6）

## 整地

`src/earthworks/` 是從 Tin `a126801a` 的 `src/lib/earthworks`（和 `tile3d/builders/earthworksCutter.ts`）原樣搬來的，只改了引入路徑。Tin 的整地和高度都已經用這裡的程式，那邊只剩相容層（`docs/mapmoor-release.md` 的「整地和高度」）。

公開的函式（型別在 `src/earthworks.d.ts`）：

| 函式 | Tin 原本的名字 |
|---|---|
| `createEarthworks({strips, getNatural, getBump, coast, getDetail, houses})` | `new Earthworks(...)`，順序相同；`houses` 是 #120 新加的，選填，見下面「坡地的房子」 |
| `getBuildingPads({areas, polylines, scale, lots, houseSize})`、`getKeptGround({polylines, scale})` | 沒有舊名（#120） |
| `createEarthworksMap()`、`getFirstCell` | `EarthworksMap` |
| `createCoast(source)` | `Coast.create` |
| `createBumps`、`getRoadStrips` | 同名 |
| `loadLandHeights(getHeights)`、`loadFineLand(getHeights)` | `LandHeights.load`、`FineLand.load` |
| `getGroundGrid()`、`getCornerWeights` | `grid.ts` 的常數，加上 `Reach`、`IndexSide`、`WallUnit`、`QuayTop`、`BedDepth`、`CoastShare` |

- `getLie` 回傳位元，數字跟 Tin 的 `Lie` 相同。
- `earthworksCutter`（`useEarthworks`、`cutInCell`）由道路那邊公開，見 `docs/geometry.md`。它記著「正在蓋的那一塊」，整個遊戲只能有這裡這一份。

### 坡地的房子（#120）

`createEarthworks` 的 `houses: {pads, kept}`，不給就逐位元不變。程式在 `src/earthworks/pads.ts`，全台同一套，不寫地點。`getBuildingPads`（`src/tile3d/buildingPads.ts`）從 `planTown` 的結果做出 `pads`：每棟的外框，和朝路的牆（跟 `floorToRoad` 認的是同一批，地圖房子和零件屋都有）。

- **只往下切，不填**：腳下切到正面最高的地面，牆外也平一圈（至少 0.8 公尺）。低的一側照舊由牆往下補。
- 底下最高的地高出正面不到 0.8 公尺就不切，平地因此不變；附近沒有路的房子也不切。
- **切面是一道擋土面**：往外 4.8～8 公尺接回原本的山坡，切得越深越長。不分階，因為最細的格子 2.4 公尺，一階要兩格，原本的坡每公尺升 1 公尺以上時分階永遠追不上山坡，會一路切到山頂；也不限制深度，因為牆裡的切口看不到，限制了房子又會懸空。每公尺升 0.9 以上、在房子和路旁的坡，遊戲本來就畫成水泥護坡（Tin 的 `steepGround.ts`），草皮不會拉長。
- **誰先**：`kept`（路和步道，照寬度再多 0.2 公尺）碰到的每一個格角都不動，所以路面高度逐位元相同。水面、岸壁、碼頭的平面也不動；碼頭後面接回山的坡可以切，最低切到碼頭頂（不切的話，碼頭邊的房子會整棟埋在山坡裡）。有空間時切面在路邊 2.5 公尺外就收完，留給路緣和停的機車。
- **人行道和路肩整條跟路一樣不動**：`kept` 的 `beside` 是路兩邊各留多寬，`getKeptGround` 照道路等級給（人行道 2.2～3 公尺，巷子路肩 1.4 公尺，跟 `sidewalks.ts` 鋪的同一組數字），不看那一段實際有沒有鋪，兩塊圖磚才會算得一樣。只鎖到牆為止：牆裡的格角，三角形有伸到牆外的人行道才鎖。
- **房子低於後面的路**：一格 2.4 公尺，鎖到剛好碰到人行道為止的話，邊會沿著格角一進一出，成為鋸齒和深坑。所以牆外離人行道 3.4 公尺（一個三角形碰得到的距離）內跟路一樣高，再用一道平整的面下到房子，照離人行道多遠算，不是一格一格算。牆離人行道更近時，地平平地接到後牆，落差藏在牆裡，所以靠路那面牆內側一格還有地。路比屋簷還高時，`Pad.walls`（一樓到屋頂）讓牆邊沒被人行道鎖住的地收在屋頂下 0.3 公尺；還是比屋頂高的，地圖沒寫高度的房子開了 `isGroundCut` 會多蓋一兩層蓋過去（最多到 `houseLevels` 的上限），不然人行道會鋪到屋頂上。
- **切面上不擺東西**：`isFace` 是被房子切過、每公尺升 0.6 以上、又比原本陡的地方。交給 `createStreet` 的 `isFace`，電線杆、機車（連格線）、花盆、路樹、雜草都避開，水泥和磚也只鋪到人行道外緣，不伸出擋土面。地圖上標了位置的東西照標的放。
- 門前的地不切；高 0.6 公尺以上的鄰居，門前和腳下的地也不准被低的那棟切掉。
- **跨圖磚**：兩邊都知道邊界外 57 公尺，各算各的，差不到 0.12 公尺；邊界兩側共用格角，不會裂。
- 遠處的兩級格子各算一次。太大格時，路和房子誰近聽誰的。
- 配 `createAreas` 的 `buildings.isGroundCut` 和 `createHouses` 的 `isGroundCut`：一樓就是正面的地面，不再因為屋後的地高而抬起來。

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

## 積雪

`src/snow.ts`（#107）：給高度和雪線，算出每一點有多少雪，0 到 1。只看地形，不用雜訊、不認得任何一座山。雪長什麼樣由 partmoor 決定，雪線幾公尺、幾月下雪由遊戲決定。

![玉山一帶：左邊是蓋上雪的地形，右邊是積雪量](shots/107/yushan.jpg)

<sub>玉山主峰在正中間，約 9 公里見方，北在上，光從西北來；雪線 2900、過渡 500，其他用預設。高度：內政部地政司 20 公尺 DTM。</sub>

| 函式 | 用在哪 |
|---|---|
| `getSnowAmount({x, z, scale, heightScale, spacing, getHeight}, rules)` | 查一點，回傳 0 到 1（這裡長不長草） |
| `createSnowMap({size, scale, heightScale, spacing, getTile, border}, rules)` | 整塊算成一張圖給 shader 讀：`{size, amount}`，每格一個 byte，0 到 255 |
| `getLandForm(place, reach)`、`createLandFormMap(tile, reach)` | 只要坡度和凹凸，不要雪：森林線以上的裸岩用得到。圖每格兩個 byte：坡度（255 是 `MostSlope`，每公尺升 2.55）、凹凸（128 是平，1 到 255 是 -1 到 1） |
| `getSnowDefaults()` | 沒給的規則用什麼數字 |

### 規則（`rules`）

單位都是地上的公尺，坡度是每公尺升幾公尺。

| 名字 | 意思 | 預設 |
|---|---|---|
| `line` | 平地從這個海拔開始有雪。**沒給或 `null` 就完全不算**，連高度都不問 | 無 |
| `edge` | 再高這麼多就蓋滿 | 必填 |
| `sun` | 正午太陽在哪一邊，正北 0 度、順時針：台灣、日本 180，南半球 0 | 必填 |
| `aspect` | 向陽面雪線高多少、背陽面低多少（直立的牆的量，斜坡照比例） | 250 |
| `hollow` | 深溝雪線低多少、尖稜高多少 | 250 |
| `blown` | 尖稜被風吹掉的比例，再高也一樣 | 0.5 |
| `reach` | 看周圍多遠來分溝和稜 | 90 |
| `steep` | 從多陡開始留不住、多陡完全沒有 | 0.9、1.6 |

所以背陽的溝裡，比 `line` 低一點也會有雪；低過 `line - aspect - hollow` 一定是 0。

### 高度怎麼給

- **兩套公尺要講清楚**：`scale` 是地上一公尺等於幾個地圖單位（`1 / cos(緯度)`），`heightScale` 是高度檔裡一公尺等於多少：原始高度給 1，跟著地圖拉長過的給 `scale`。兩個都必填，少給就報錯。
- `spacing` 是相鄰兩個高度隔幾個地圖單位。坡度跟這個距離有關，一點和一張圖要給同一個 `spacing` 才會同值。
- `getTile(東, 南)`：`(0, 0)` 是自己，其他是旁邊的圖磚（往東幾塊、往南幾塊），由北到南、由西到東排，跟高度圖磚一樣。鄰居都在，接縫兩邊就跟整片一起算的相同；還沒載到就給 `null`，那一邊先估，載到後重算一次。
- shader 要平滑取樣到邊緣，給 `border: 1`，圖會多帶一圈鄰居的格子。
- `createSnowMap` 回傳 `null` 表示整塊沒有雪，不用建貼圖。
- 不知道高度的地方當成沒有雪。

### 花多少時間

每塊圖磚做一次，不是每幀。雲端容器、Node，玉山那塊，鄰居都在，40 次的中位數（毫秒）；**真手機未實測**。

| 圖磚（第 12 級） | 有雪 | 整塊低於雪線 | 沒給雪線 | `createLandFormMap` |
|---|---|---|---|---|
| 512 × 512 | 11 | 0.3 | 0 | 15 |
| 256 × 256（半尺寸） | 3.3 | 0.1 | 0 | 3.6 |

查一點：有雪的高度約 3 微秒（加上 21 次 `getHeight`），低處約 0.5 微秒，只問一次高度。坡度和凹凸另成一個函式，不叫就不花時間。

### 驗過什麼

- `test/snow.test.ts`：平地、牆、溝、稜、南北坡、南北半球、兩套公尺、兩種用法同值、圖磚接縫、缺鄰居、缺高度。`test/fixtures/yushan.heights.gz` 是玉山主峰四周 256 × 256 格真高度，跨四塊圖磚。
- 富士山的高度只有 Terrain Tiles 有，所以由 CI 的 `online` 抓真圖驗同一組條件，圖存在那次執行的 `shots`。
- 同樣高度比平均積雪量（雪線：玉山 2900、富士山 2700，過渡都是 500）：

| | 溝 | 稜 | 背陽 | 向陽 | 緩坡 | 陡壁 |
|---|---|---|---|---|---|---|
| 玉山 | 0.84 | 0.18 | 0.84 | 0.43 | 0.96 | 0.07 |
| 富士山 | 0.71 | 0.21 | 0.63 | 0.22 | 0.95 | 0.07 |

## 岸邊

`src/tile3d/shore/` 和 `src/tile3d/handlers/ShoreHandler.ts` 來自 Tin `28f85104`（`coastSource` 的線狀防波堤、消波塊、水溝是 `a5050e0b`），規則一字不改，只有貼圖編號改成傳入。公開的函式（型別在 `src/shore.d.ts`）：

| 函式 | Tin 原本的名字 |
|---|---|
| `getShoreOnTile`、`moveShore` | 同名（`coastSource`）：這塊圖磚有哪些水、港池、港區、防波堤，和沒有牆的線狀防波堤、突堤（`barriers`） |
| `getBarrierTypes()` | `BarrierTypes`：跟鄰居圖磚要 `barriers` 時用的種類名 |
| `createTileCoast({map, own, around, getNatural, scale})` | `coastSource` 的 `getCoast`；結果就是 `createCoast` 的物件 |
| `layQuays({map, scale, rules})` | 同名：港區換成水泥、柏油或石頭地；`rules` 選填，見 `docs/neighbours.md`「剩下的碎塊」（#152） |
| `createWaterFlow({own, loadAround, getHeights, scale})` | `WaterFlow.create`：水往哪流、多陡 |
| `createShoreGround({map, flow, scale, materialNumbers, coast})` | `ShoreHandler`：溪、岸、河心的面 |
| `createDitches({lines, flow, scale, materialNumbers})`、`isDitchGround({ground, materialNumbers})` | `DitchHandler`、`isDitchGround`：水泥水溝（#43 判成 `ditch` 的線） |
| `createWaterLevels({lines, getHeights, scale, rules})`、`getWaterLevelDefaults()` | 沒有舊名（#214）：大排的水面多高，見下面「大排的水位」 |
| `createRoadBarriers({drops, map, scale, rules})` | 沒有舊名（#171）：路和旁邊的落差或水之間的矮牆、護欄，見下面「路邊的矮牆」 |
| `digDitches({lines, flow, scale, materialNumbers, sizes, profiles, covers})` | 沒有舊名（tin-apocalypse#1156）：同一批水溝的立體版，近看用。見下面「水溝的立體版」 |
| `getQuayWalls`、`getQuayFittings` | 同名：岸壁和路緣、繫船柱和輪胎 |
| `createSeaWalls({map, own, around, coast, scale, materialNumbers, sizes, facing})`、`getSeaWallTypes()` | 沒有舊名（#119）：海堤。見下面「海堤」 |
| `levelSea`、`extendSeaToWalls` | `levelSea`、`reachWalls`：海面拉平、水延伸到岸壁後面。直接改傳入的陣列 |
| `getWaterMap`、`readWaterMap`、`readWallWater` | 同名：哪裡看得到水 |
| `stackArmour(input, rules)` | 同名（`breakwaterArmour`）：防波堤外海側的消波塊，每顆的位置、方向、大小 |
| `stampArmour(map, pieces, tileSize)` | 同名（`armourMap`）：消波塊蓋到的水格標成「牆下的水」，直接改水圖 |
| `getShoreMarks()` | `SeaLevelFlag`、`StripeMark`、`WaterCells`、`DitchFlag`、`TrenchFlag`、`TrenchMark`、`PipeDepth` 七個數字，shader 要對得上 |

- **材質**：遊戲傳入 `water`、`shore`、`concrete` 的編號（給整張地面的表也可以）。用到的代號沒有編號會直接報錯並寫出是哪個。
- **順序**：`getShoreOnTile` → `layQuays` → `createTileCoast` → 整地 → 在 `useEarthworks` 裡取 `createShoreGround` 的面 → `createSeaWalls` → `levelSea` → `stackArmour` → `getWaterMap` → `stampArmour` → `extendSeaToWalls`。
- **海邊沒有岸坡**（#152）：`createShoreGround` 的岸坡是給河用的，靠水 1.6 公尺在聚落裡畫成水泥岸牆。海邊的岸由 `createCoast` 和 `getQuayWalls` 負責；`levelSea` 把碰到水的三角形放到海面，岸坡跟著藏進碼頭底下，但整個在陸地側的三角形留在原地，碼頭頂上就剩一塊塊米色、中間一道暗影的碎片。給 `createShoreGround` 傳 `coast`，海邊有岸壁的地方和聚落旁就不做這些三角形；自然海岸的泥和草、河岸、水面都不變。不傳就跟以前一樣。
- **水溝**：判成水溝的線不要給 `createShoreGround`，它的面也不要給 `levelSea`（水溝一路貼著地面）；`getWaterMap` 要給。
- **水溝的立體版**（`digDitches`，`src/tile3d/shore/ditches.ts`）：地面網格最細 2.4 公尺，挖不出 1.2 公尺的溝，所以地形高度不動，改成讓地面開洞。
  - `concrete`：內壁、溝底、溝緣、兩端的端牆，像圍牆一樣站在地上（高度從地面算，往下是負的）。整塊圖磚的溝先用 Clipper 併成一個外框再長出來，所以轉彎斜接、分岔相通、並排共用溝緣。離開圖磚的那一端不做端牆，其他端牆有涵管口。`others` 給天然的溪：溝在溪岸外（`bank`）收頭，剩下那截照平的畫。
  - `ground`：溝底的水面，V 是 `trench`。`opening`：地形不能畫的範圍（三角形的 x、z），邊緣藏在溝緣底下。`cutGround(projected)`：把草地、空地這些先畫的面在溝口剪掉；橫過去的路後畫，不剪。
  - 遠看沒有立體的，要跟 `createDitches` 一起用：遠處畫平的那條，地形開了洞的地方不畫它。
  - 挖溝出錯時只少掉這塊圖磚的立體水溝（回傳空的、主控台留 `mapmoor: ditches of a tile left flat`），圖磚其他東西照常出來；沒給材質編號仍然丟錯。整條都在水裡的溝曾讓整塊圖磚載不進來（tin-apocalypse#1234）。
- **幾種溝一張表**（#171）：`profiles` 一種溝一列，用 `judged.type` 對；加一種就加一列，程式不用動。沒給 `profiles` 時全部同一種，輸出跟以前相同。
  - 一列有：`depth`、`waterDepth`、`rim`、`lip`、`batter`（壁腳往內縮多少，0 是直壁）、`pipe`（盡頭涵管口半徑，0 不畫）、`look`（`concrete`／`earth`，寫在 V 的記號，顏色由遊戲畫）。寬度在線上（圖上的，或規則給的）。
  - 例：`{ditch: {depth: 0.75}, channel: {depth: 1.8, waterDepth: 0.5, rim: 0.35}, earthDitch: {depth: 0.5, batter: 0.3, look: 'earth', pipe: 0}}`。
  - 淺的遇到深的，停在深的那條的緣，出一個涵管口。`depths` 是 `opening` 每個三角形底下多深，給遊戲算人踩到哪。
- **路蓋住的地方**（#171）：`covers` 給躺在地上的路、步道、鐵軌，底下就不挖，兩側各收一道端牆和溝緣，像涵洞口；貼著路、有一半在路底下的溝只留露出來的那一半，剩不到 0.5 公尺就不開。沒給時照舊一路挖過去，溝緣會露在路面上。高架不要給。
- **溝裡的水跟看到的一樣深**：大排從牆邊就是深水。`getWaterMap` 的 `isBelowWall` 加上 `createDitchLines(大排, scale).isNear(x, z, 0.6 * scale)`，走不走得進去、車會不會熄火就跟畫面一致。

### 大排的水位（#214）
`digDitches` 原本讓水面、溝底跟地面保持固定距離，地面斜，水就跟著斜；地面往下游隆起，水就往上爬。`createWaterLevels`（`src/tile3d/shore/waterLevels.ts`）先算水面多高，再給 `digDitches` 的 `levels` 和 `getGround`，`profiles` 有 `hasLevel: true` 的那種溝就照它做：水面、溝底是平的，牆從岸頂一路接到溝底，兩岸不一樣高就一邊牆高一邊牆低。三樣少一樣都跟以前逐位元相同。地形照舊不動，所以跨過去的路和橋不會下沉。

- **水位**：離較低的那一岸 `drop`（1.3 公尺），而且不高過上游 `level`（300 公尺）內任何一處；再遠的慢慢不算，到 `reach`（540 公尺）為止。地面隆起比 300 公尺長，或要挖到比 `most`（3 公尺）還深時，水才會再升。
- **接縫**：給的線要含周圍八塊圖磚的。高度只看 `reach` 以內的上游，兩塊圖磚看到的一樣，算出來就一樣。岸高問的是原始地形（不含路和房子挖填），那些只有自己那塊知道。
- **匯流**：頭尾碰到別條就接著算；流進別條之前降到那條的水面（`ease`，每公尺 0.05），不留一階。
- **`beds`**：`opening` 每個角底下溝底的高度（公尺，跟 `getGround` 同一把尺），給遊戲算人、車掉到哪。有它就不要用 `depths` 反推。`hasLevel` 沒開的是 NaN。
- 哪些線算「這種水」由遊戲挑；這裡不看 `river`、`canal`，溪也能用。程式不認得地點。
- 找過的：沒有現成套件做這件事；上游累積最低值和沿線取樣幾十行，自己寫。

`NODE_USE_ENV_PROXY=1 node docs/d2/waterLevels.mjs` 量真圖磚（2027-01-02，每處 5 × 5 塊，雲端容器，真手機未測）。「兩岸高低差」就是改前水面斜多少，改後是 0：

| 地方 | 大排公里 | 兩岸高低差 中位／95%／最大 | 每 100 公尺沿水往上爬 | 岸到水 中位／95%／最大 | 接縫兩邊差 |
|---|---|---|---|---|---|
| 竹南 | 1.6 | 0.09／0.21／0.30 | 0.754 → 0.042 | 1.71／2.49／3.06 | 7 處，0 |
| 豐原 | 4.0 | 0.14／0.36／0.55 | 0.677 → 0.001 | 1.39／2.58／3.10 | 7 處，0 |
| 虎尾 | 5.9 | 0.05／0.15／0.22 | 0.474 → 0.003 | 1.58／2.17／2.71 | 14 處，0 |
| 壯圍 | 16.0 | 0.04／0.17／0.43 | 0.411 → 0.022 | 1.46／2.25／3.06 | 26 處，0 |
| 烏來 | 0.2 | 2.41／3.19／3.19 | 4.512 → 2.814 | 2.05／3.38／3.73 | 沒有接縫 |

每塊多 3～9 毫秒。烏來那條在陡坡上，地形太粗，照 `most` 停住，水還會往上爬。

### 路邊的矮牆（#171）
`createRoadBarriers` 不管旁邊是什麼：給它有寬度的線（`drops`：大排，以後也可以是河堤、擋土牆上緣），車道沿著走、路邊離它的邊 `beside`（5 公尺）以內的那一側就立矮牆，寬過 `railFrom`（3 公尺）再加護欄。

- 輸出是一般的 `wall`、`fence` 線（牆帶 `width`），交給 `createMapObjects` 畫，不另外做模型；`faces` 是同一批牆的碰撞面，格式同 `createSeaWalls`。
- 牆沿著溝真正露出來的邊立。`covers` 跟 `digDitches` 給同一份：路跨過溝的地方，兩側各一道，像橋欄。沒給時用 `openBarriers`（#156）在路穿過的地方斷開。
- 數字都是 `rules` 的參數：`beside`、`outset`、`rim`（跟溝的一樣）、`wallHeight`（0.7）、`wallWidth`（0.25）、`railHeight`（0.5，0 不加）、`railFrom`、`railMaterial`、`leastPiece`（2.5）、`gaps`。尺寸照一般工程常識估，沒有實地量。
  - 找過現成的：沒有能沿線生出溝、又管接頭和圖磚接縫的套件；外框的偏移和合併用已經在用的 Clipper（Boost 授權）。
- **海堤**（`createSeaWalls`，`src/tile3d/shore/seaWalls.ts`、`seaWallFacing.ts`，#119）：OSM 的 `barrier=wall`＋`wall=seawall`。全台同一套規則，不寫地點。
  - **高度**：有 `height` 照標籤（2027-01-01 掃過五十多個港附近的圖磚，只有綠島、小琉球、台中港、淡水、七美有這種牆，沒有一條標高度）。沒有時看面不面向外海：面向的 `high` 4 公尺，其他 `low` 1.3 公尺。兩個都是起始值，不是量測值，遊戲用 `sizes` 覆蓋。原本一律 1 公尺，理由是從碼頭要看得到海（tin-apocalypse#655），所以只有面向外海的才做高。
  - **面向外海**：牆上約每 4.4 公尺一點，往兩側各看七個方向（0°、±15°、±30°、±45°）。先過牆腳的地（最多 50 公尺），碰到水之後 100 公尺內要離開港池，再往外 250 公尺沒有陸地、港池、別的堤；同一側看到兩個方向就算。左右 30 公尺內的點一起投票，過半才算，所以不會每個轉角換高度；高低之間用約 4 公尺的斜頂接。點落在圖磚邊長的 1/128，左右鄰格算出同一批點，接縫兩邊一樣高。壓在哪種面上不看：港嘴的短牆常常不在防波堤面上。
  - **形狀**：頂寬 0.8 公尺，每往下 1 公尺兩側各寬 0.15。牆腳不伸出碼頭邊、不壓到旁邊的路，那一側就比較直。
  - **缺口**：任何路線（車道、步道、鐵路）穿過，或路的端點就在牆上，留路寬加兩側各 0.6 公尺；斜著穿過留比較長。上橋的路不要傳進來。圖上兩條牆之間本來就斷開的地方不會接起來。**斜坡不另外做**：牆立在地上，缺口裡就是整地過的路面，高低差已經由整地做成坡道（`getRoadStrips`）。
  - **推論牆**（`extend: true`，預設關）：圖上的牆端點在水邊 6 公尺內，而那段岸是海和港池之間 8～50 公尺寬的窄堤時，沿外海側把牆接下去（牆腳離水約 2.4 公尺：更外面畫出來的地是斜的，牆頂會跟著起伏），到堤頭或下一道牆為止。沒人畫過這段牆，所以是獨立開關：外側不是開闊海面、後面已經有牆、路穿過，都會停；不到 15 公尺或超過 300 公尺就整段不接；窄於 8 公尺的是圖資的縫或太窄放不下（常在港嘴），不算堤。內側凸出短堤、碼頭的地方可以比 50 公尺寬，最多 25 公尺長。程式：`seaWallExtension.ts`。2027-01-01 用真圖磚看過 9 處：只有綠島南寮（外堤到堤頭，約 160 公尺）、台中港北側（兩道牆之間約 120 公尺）各接一段，公館、小琉球兩港、淡水、七美都沒有多出來。
  - `faces` 是擋人的線（牆腳外框和兩端），要不要擋、多高才擋由遊戲決定。
  - 遊戲接上：`getShoreOnTile` 要給 `polylines`，鄰居圖磚多要 `getSeaWallTypes()` 的種類，`createMapObjects` 加 `hasSeaWalls: true`（不然會畫兩次）。都不接的話照舊是 1 公尺的直牆。
  - 判斷有沒有現成的：沒有套件做「沿線長出有收分、有開口的牆」，自己寫。
- **碼頭、防波堤頂、屋前空地分開**（#119，選配）：三樣原本都是 `concrete`。遊戲在材質編號表多給 `quay_concrete`（碼頭、港區、港內併入碼頭的路、岸壁和路緣）、`breakwater_concrete`（堤頂和堤上的路）、`sea_wall`（海堤）就分得開；沒給的用 `getFinerMaterials()` 寫的那個代號，畫面不變。屋前空地一直是 `concrete`。
  - 堤頂跟旁邊的碼頭原本併成一塊，要分開再給 `layQuays` 加 `keepBreakwaters: true`（那塊的 `isBreakwater` 是 true）；不加就跟碼頭同一個代號。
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
