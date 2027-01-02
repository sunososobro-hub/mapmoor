# mapmoor

把 OpenStreetMap 資料變成遊戲地圖的共用程式。

![同一塊真實圖磚：原始線條與解析後加上建物幾何的前後對照](docs/images/before-after.gif)

<sub>楊梅車站一帶的一塊測試圖磚（`test/fixtures/54821_28082.pbf`）。線條解析與建物的牆、屋頂、外牆顏色規則用本庫程式（顏色值是測試用的 Tin 數值）；道路、水面、綠地的平面色塊和打光是出圖時另外畫的，不是遊戲畫面。© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors；建物輪廓可能含 Overture Maps（ODbL；Shi et al., CC BY 4.0）。</sub>

```mermaid
flowchart LR
  osm[OSM 圖磚] --> parse[解析＋材質分類<br>已有公開函式]
  parse --> road[道路幾何]
  parse --> land[地形<br>高度與整地]
  parse --> house[建物]
  road --> view[畫面<br>遊戲負責畫]
  land --> view
  house --> view
```

<details>
<summary><b>目前狀態</b></summary>

有套件骨架、載入方式。Tin 都接上了：材質分類、圖磚讀取、整地和高度、道路、建物、岸邊、消波塊。已經有的：

- 路面／地面材質分類（下一節）
- 圖磚讀取與 OSM 解析：[`docs/vector.md`](docs/vector.md)
- 看鄰居判定這是什麼（小溪還是水溝、山徑還是鋪面步道、堤上的路併入碼頭、沒標示的地鋪什麼），規則可以加、數字可以改：[`docs/neighbours.md`](docs/neighbours.md)
- 地形高度的抓取與解碼、整地（路切進山坡、海岸和碼頭的高低）、外加一塊地；岸邊（岸、碼頭、岸壁、水流、海面、哪裡有水、水溝、消波塊）：[`docs/ground.md`](docs/ground.md)
- 積雪量：照真實地形的高度、坡度、坡向、溝谷，算出哪裡有多少雪：[`docs/ground.md`](docs/ground.md) 的「積雪」
- 道路、路口、人行道、標線、路邊物件、電線的幾何，和把東西鋪在地上的工具：[`docs/geometry.md`](docs/geometry.md)
- 車道圖：每條車道的中心線、路口裡哪條道能轉去哪：[`docs/geometry.md`](docs/geometry.md) 的「車道圖」
- 停車場排格：依外框和出入口排出車格、車道、分隔島：[`docs/geometry.md`](docs/geometry.md) 的「停車場排格」
- 橋：哪些路和步道上橋、橋面多高、人站在哪一層、吊橋：[`docs/bridges.md`](docs/bridges.md)
- 國道：平順的橋面、護欄走哪裡、路肩和白邊線：[`docs/motorways.md`](docs/motorways.md)
- 哪裡能放什麼（草、坡面植物、石塊、雜草叢查同一份面分類，和水溝、溝蓋、人孔的占位表），和樹林裡哪裡長得下樹的網格：[`docs/placement.md`](docs/placement.md)
- 圖上沒標的樹林：用 ESA WorldCover 補，獨立一層，遊戲自己決定要不要用，[`docs/woods.md`](docs/woods.md)
- 哪裡是哪一型的林（闊葉、針葉、竹林、紅樹林……）、多高種什麼樹：用農業部的林型分布圖，遊戲自己決定要不要用，[`docs/forest-types.md`](docs/forest-types.md)
- 路邊的紅線、黃線：有縣市開放圖資的地方（現在是台北市）照圖資畫，對到遊戲的路緣，[`docs/kerb-paint.md`](docs/kerb-paint.md)
- 一個地方一年多少雨、港區的地從天上看多亮，給遊戲調舊水泥的色調：[`docs/tones.md`](docs/tones.md)
- 製圖工具：全台圖磚、富士山圖磚、高度檔都由這裡做，換上線要 owner 核准，[`docs/map-tools.md`](docs/map-tools.md)
- 廟和公園：只標宗教場所的建物也算廟；公園鋪草地、種樹，路邊的東西不進去：[`docs/temples-and-parks.md`](docs/temples-and-parks.md)
- 建物和各種地面：牆、屋頂、騎樓、店面、連棟、工地、果園，以及用遊戲自己的零件屋排街：[`docs/d3.md`](docs/d3.md)

[Tin](https://github.com/sunososobro-hub/tin-apocalypse) 的舊地圖程式和相容層已移除；還沒搬的是近海礫石（#66）。

</details>

<details>
<summary><b>材質分類</b></summary>

`classifyGround({kind, tags, object, choices, pathMaterial, intersectionMaterial})` 回傳 `{material, basis}`。

- 順序：呼叫端指定的單一物件（`object` 如 `way/123`，`basis: 'object'`）→ `surface` 標籤（只認 `paving_stones`、`concrete`、`asphalt`，`'surface'`）→ 該類別的預設（`'default'`）。
- 水面和鐵軌不吃指定；`material: null` 表示這類東西沒有地面。
- 步道除了 `wood`、`asphalt` 都是 `paving_stones`；車道只有 `paving_stones` 會改材質；面只有 `pavement`、`asphalt`、`roadwayArea`、`roadwayIntersection`、`quay`（碼頭、港區陸地）吃 `surface`。
- 車道的材質從 `tags` 的道路類別讀；呼叫端已經算好就傳 `pathMaterial`（沒有材質傳 `null`）。步道只有 `pathMaterial` 傳 `wood`／`asphalt` 才不是路磚：向量圖磚的步道不帶材質，光有 `surface=wood` 仍是路磚（照 Tin 現況）。
- 指定表每次傳入，模組不記任何東西；原始設定先用 `parseGroundChoices` 濾過。
- `getPathParams`（向量圖磚標籤）和 `getPathParamsFromTags`（Overpass 標籤）回傳路面類別、材質、車道、寬度。

材質代號（只增不改）：`asphalt`、`concrete`、`paving_stones`、`cobblestone`、`dirt`、`sand`、`gravel`、`wood`、`rock`、`grass`、`soil`、`manicured_grass`、`garden`、`forest_floor`、`farmland`、`water`、`pitch`、`cycleway`、`helipad`。

水泥還可以再分細（選配，不在上面的表裡）：`quay_concrete`、`breakwater_concrete`、`sea_wall`，見 [`docs/ground.md`](docs/ground.md) 的「岸邊」。

可以指定給單一物件的（`ChoiceNames`）：`paving_stones`、`concrete`、`asphalt`、`cobblestone`、`grass`、`soil`、`sand`、`rock`。

</details>

<details>
<summary><b>四個 repo 的分工</b></summary>

| Repo | 負責 |
|---|---|
| mapmoor | OSM 解析、圖磚、道路幾何、地形、建物生成及材質分類 |
| [meshmoor](https://github.com/sunososobro-hub/meshmoor) | 模型、貼圖、烘焙、LOD |
| [partmoor](https://github.com/sunososobro-hub/partmoor) | Shader、光影及通用渲染 |
| [tin-apocalypse](https://github.com/sunososobro-hub/tin-apocalypse) | 遊戲玩法、場景參數及整合 |

搬遷順序見 [`docs/migration-plan.md`](docs/migration-plan.md)。

mapmoor 只決定「這塊是什麼材質」，輸出材質分類代號和幾何資料；貼圖、畫法和參數不放這裡。

</details>

<details>
<summary><b>怎麼載入</b></summary>

線上版本優先，載不到就用遊戲內的本地副本；主執行緒和 Worker 一定是同一版。用法、換版、退版見 [`docs/release.md`](docs/release.md)。

</details>

<details>
<summary><b>開發</b></summary>

```
npm ci
npm run build          # src/ → dist/，dist/ 要一起提交
npm test               # 型別、dist/ 是否最新、發布檢查、單元測試
npm run test:browser   # 真的 Chromium：主執行緒＋兩種 Worker，WebGPU 和 WebGL2
npm run test:online    # 從真的 CDN 載入目前這個 commit（要先推上去）
```

</details>

## 授權與出處

程式為 [MIT](LICENSE)。日後搬入的程式源自 [streets.gl](https://github.com/StrandedKitty/streets-gl)（MIT，© StrandedKitty）；地圖資料來自 © OpenStreetMap contributors（ODbL）。詳見 [NOTICE](NOTICE)。
