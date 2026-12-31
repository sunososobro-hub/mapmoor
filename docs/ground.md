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
- 依整地切開地面的 `useEarthworks`、`isCellChanged`、`cutInCell`（`earthworksCutter`）跟道路一起公開，見 `docs/geometry.md`。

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
