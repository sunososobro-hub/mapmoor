# Tin 地圖程式搬遷計畫

依 `tin-apocalypse` 的 `4e4bb82` 盤點（2026-12-31）。行號會變，開工前先重查。
`TP` 指 Tin 的 `src/lib/tile-processing`。

## 原則

- 只搬家，不順手改畫面。要改畫面另外開單。
- 一塊程式同一時間只有一份正本：搬遷單完成前在 Tin，完成後在 mapmoor。
- 對外的名字、參數、預設值、回傳形狀只能新增。Tin 先留相容層，最後一階段才拿掉。
- 線上載入優先；載不到就用遊戲內同版的本地副本。
- 每階段都要有前後畫面和效能比較，手機 FPS、幀時間不得退化，WebGPU 和 WebGL2 都要跑過。
- mapmoor 只回答「這塊是什麼、形狀在哪」。貼圖檔在 Meshmoor，畫法在 Partmoor，用哪張圖、參數多少由 Tin 決定。

## 現有模組與歸屬

| Tin 的位置 | 做什麼 | 歸屬 |
|---|---|---|
| `TP/vector` | 圖磚讀取、OSM 標籤解析、路面表 | Mapmoor |
| `TP/tile3d/handlers`、`builders` | 道路、面、建物的幾何 | Mapmoor；先拆掉遊戲碼引用 |
| `TP/tile3d/groundMaterials.ts` | 地面材質的選擇規則 | 規則歸 Mapmoor；貼圖編號與比例留 Tin |
| `TP/tile3d/textures.ts` | 貼圖編號 `ProjectedTextures` | Tin |
| `TP/**/taiwan` | 街道植栽、盆栽、雜草等 | 逐檔判斷；五個檔引用 `roadSpace` |
| `src/lib/road-graph` | 路網；正式碼外部套件只有 `rbush` | Mapmoor |
| `src/lib/earthworks` | 路基、海岸整地；正式碼沒有引用遊戲碼 | Mapmoor |
| `src/app/terrain` | 高度抓取、解碼、GPU 貼圖 | 抓取與解碼歸 Mapmoor；GPU 部分不搬 |
| 岸邊：`TP/tile3d` 的 `shores`、`smoothShore`、`seaSurface`、`coastSource`、`waterMap`、`flow`、`quays`、`quayWalls`、`quayFittings`、`handlers/ShoreHandler`、`builders/earthworksCutter`；消波塊 `breakwaterArmour`、`armourMap`（#52）；水溝 `handlers/DitchHandler`（#43） | 水岸、碼頭、水面的幾何 | Mapmoor（D2），已搬到 `src/tile3d/shore/`，Tin 還沒接 |
| 自製島（Tin #1031，計畫寫好後才加的）：`src/lib/scenery/island.ts`、`islandHeights.ts`、`src/app/terrain/islandLand.ts`、`src/lib/earthworks/fineLand.ts`，和 `Tile3DFromVectorProvider`、`fetchVectorTile` 的接線 | 在原本的地圖上加一座自己的島 | 做成通用的「外加一塊地」歸 Mapmoor（D2）：傳入圖磚檔、高度檔、原點和範圍；島的檔名、座標、起點、哪個模式顯示，留 Tin |
| `tools/map/island` | 切島的圖磚和高度檔；`project.mjs` 另有一份座標 | 跟 E1 一起看，座標只留一份 |
| `src/app/world/worker` | 圖磚 Worker 與訊息協定 | 協定歸 Mapmoor；指定表由 Tin 傳入 |
| `src/app/three` | 畫面；`landCover.ts` 內有一段地面分類 | 分類改讀 Mapmoor；畫法歸 Partmoor，不在本計畫 |
| `src/lib/math` | 全遊戲共用的數學 | 未定，在骨架單決定 |
| `tools/map`、`tools/dem` | 圖磚與高度檔製作 | Mapmoor；需 owner 放行 |

## 路面材質現在怎麼決定

1. 圖磚標籤的 `highway` 類別和 `surface` 查表得到 `pathMaterial`。表有兩份：
   - `TP/vector/qualifiers/factories/vector-tile/helpers/getPathParams.ts`（執行時走這份）
   - `TP/vector/qualifiers/factories/osm/helpers/getPathParamsFromTags.ts`（Overpass 用，`CombinedVectorFeatureProvider` 目前不呼叫）
   - `surface` 對照相同；第一份多了 `defaultOnewayLanes`、`pedestrian` 寬 8、車道預設 1。
2. `TP/tile3d/handlers/VectorPolylineHandler.ts` 的 `getPathParams`（294 行起）把 `pathMaterial` 換成貼圖編號。步道除了 `wood`、`asphalt`，都用路磚。
3. `groundMaterials.ts` 再覆寫一次，順序是：單一物件指定（`way/123`）→ `surface` 標籤（只認 `paving_stones`、`concrete`、`asphalt`）→ 預設。套用處是 `VectorPolylineHandler.ts` 的 `chooseGround`（154 行起）和 `VectorAreaHandler.ts`（54、943 行起）。
4. `src/app/three/landCover.ts`（44 行起）再由貼圖編號反推地面分類。

搬的時候容易漏的：

- 第 1 步把 `paving_stones` 歸成 `cobblestone`，靠第 3 步改回路磚。兩步要一起搬。
- 向量圖磚的步道不帶 `pathMaterial`：`surface=wood` 的步道現在畫路磚。模組照現況。
- 第 3 步直接回傳貼圖編號。搬到 mapmoor 後改回傳材質代號，編號對照留在 Tin。
- 單一物件指定存在模組層變數，主執行緒和 Worker 各設一次。改成由呼叫端傳入。

## 會擋住搬遷的引用

| 位置 | 引用 |
|---|---|
| `TP/tile3d/handlers/VectorAreaHandler.ts:29` | households |
| `TP/tile3d/providers/Tile3DFromVectorProvider.ts:53-70` | traffic、roadSpace、cars、landmarks |
| `TP` 的 `taiwan`：`keepOffRoads`、`pots`、`streetTrees`、`TaiwanTownHandler`、`weeds` | roadSpace |
| `TP` 多處 | `app/Config`、`app/Utils` |
| `TP` 數處 | `lib/game/shopPlacing`、`lib/game/shopKinds`、`app/three/ringGrid`（兩處）、`app/three/forestLand` |
| `TP/vector/qualifiers/factories/osm/helpers/tagHelpers.ts:1-2` | 顏色表、Utils |
| `src/app/terrain/TerrainHeightLoader.ts:5` | `three/engineChoice` |
| `src/app/world/worker/MapWorker.ts:4` | `three/timing` |

另外，`partmoorBootstrap.ts` 用 `<script>` 元素載入，Worker 裡沒有這個東西；地圖程式跑在 Worker，載入方式要另外設計。

## 階段

| 階段 | 單 | 內容 | 依賴 |
|---|---|---|---|
| A 準備 | A1 | 搬遷前的畫面與效能基準 | 無 |
| | A2 | 套件骨架、發布、線上載入與本地 fallback | 無；載入部分先看 Tin #1022 |
| B 路面材質（優先） | B1 | Tin 兩份路面表併成一份 | A1 |
| | B2 | 材質分類模組 | A2、B1 |
| | B3 | Tin 接上分類模組 | B2 |
| | B4 | `landCover` 改讀材質代號 | B3 |
| C 解析與解耦 | C1 | OSM 解析、向量圖磚讀取 | B3 |
| | C2 | 切斷對遊戲碼的引用 | B3 |
| D 幾何 | D1 | 道路幾何、路網 | C1、C2 |
| | D2 | 地形高度、整地 | C1、C2 |
| | D3 | 建物生成 | C1、C2 |
| E 資料製作 | E1 | 圖磚與高度檔製作工具 | C1、owner 放行 |
| F 收尾 | F1 | 移除 Tin 舊碼與相容層 | B4、D1、D2、D3 |

C、D 段每張都包含 Tin 端的接線 PR，接好並驗收完才算完成。

`ringGrid` 屬於留在 Tin 的地形環；地圖程式引用它的兩處要在 C2 改成傳入。

## 怎麼量

- 畫面：固定機位，同光線、同天候，前後各一張，WebGPU 和 WebGL2（網址加 `&gpu=webgl`）都拍，圖要實際看過。
- CI：`npm run build && node tools/perfgate.mjs` 不放寬基準；升上 `main` 前的 `promotegate` 通過。
- 真手機（有需要才量）：CI 量不到真手機的 FPS 和顯卡時間（Tin `docs/perf-gate.md`）。照 Tin #598 的規格量：ROG 6 等級、關閉鎖幀、同畫質、同路線，記平均 FPS、p95／p99 幀時間、最慢幀、超過 50 ms 和 250 ms 的次數。遊戲內可用 `FrameMeter` 複製紀錄。
- 沒有真機就寫「真手機未測」，不擋上線；上線條件以總單 mapmoor#1 的「上線條件」為準。不可用軟體渲染冒充真機。

## 授權

- 搬入的程式源自 streets.gl：MIT，Copyright (c) 2020-2023 StrandedKitty，聲明已放在 `NOTICE`。
- OpenStreetMap、Overture 房子輪廓：ODbL，畫面上的標示不能拿掉。
- Shi 等人的東亞房子資料：CC BY 4.0。內政部 20 m DTM：政府資料開放授權第 1 版。Terrain Tiles：依各來源標示。
- 套件：clipper-lib（Boost 1.0）、pmtiles（BSD-3-Clause）、rbush（MIT）等，以 Tin `docs/licenses.md` 為準。搬到用它們的程式時補進 `NOTICE`。
- 完整盤點見 Tin `docs/licenses.md`。

## 還沒確認

- `src/lib/math` 要搬、複製還是做成共用套件。
- Tin #519 寫「地形環、地圖分頁、頂點壓縮不抽」。這幾項屬於畫面端，本計畫先不搬。
- `VectorAreaHandler.ts` 完整的面類型對照只核對了吃 `surface` 的五類（pavement、asphalt、roadwayArea、roadwayIntersection，以及 Tin #1018 加的 quay）。
- `TP` 的 `taiwan` 目錄還沒逐檔分類。
- 地圖以外的檔頭授權聲明沒有逐檔查；搬每個檔時要看。
