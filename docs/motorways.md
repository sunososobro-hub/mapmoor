# 國道（#169）

給遊戲三樣資料：橋面平順、護欄走哪裡、路肩和白邊線在哪。遊戲決定怎麼畫。全台國道和匝道同一套規則，不寫地點。型別在 `src/motorways.d.ts`、`src/bridges.d.ts`，只增不改。

![圓山：上改前、下改後，高度放大 13 倍](shots/169/profile-yuanshan.jpg)

![左改前、右改後：圓山、機場系統交流道、湖口](shots/169/before-after.jpg)

<sub>遊戲本機版（WebGPU，軟體繪圖），右邊的護欄、路肩是試畫的方塊，只用來看位置。拍圖點：`25.07480,121.52640,24,115,45`、`25.03384,121.29158,28,53,110`、`24.87650,121.04874,18,100,40`。</sub>

## 用法
```js
// 每塊圖磚（Worker），在其他東西改動 map 之前
const rules = {...遊戲原本的橋規則, motorways: {}};                       // 不給 motorways 就跟以前逐位元相同
const roads = map.getRoadBridges({map: tile, size, scale, rules, materialNumbers});
const {pieces} = map.getMotorways({map: tile, size, scale, isRaised: roads.isRaised});   // 一串數字，傳回頁面

// 有周圍圖磚的那一邊（頁面）
const decks = yield* map.buildBridgeDecksInSteps({tiles, getGround, rules, scale, isLoaded});
const edges = yield* map.getMotorwayEdgesInSteps({tiles: motorwayTiles, getGround, decks, scale});
const index = map.createDeckIndex({segments: edges.decks, scale});      // 加了路肩的橋面：人站在路肩上不會掉下去
```

| 函式 | 做什麼 |
|---|---|
| `getMotorways({map, size, scale, rules, isRaised})` | 這塊圖磚裡的國道，和兩側到房子、別的路還有多少空間。`isRaised` 用 `getRoadBridges` 的（短的涵洞留在地上）；不給就照地圖寫的橋 |
| `getMotorwayEdges({tiles, getGround, decks, scale, rules})`、`…InSteps` | `barriers`（護欄）、`shoulders`（路肩）、`decks`（同一批橋面，國道的多了 `shoulderLeft`、`shoulderRight`） |
| `getMotorwayRules(rules)` | 所有參數和預設值 |
| `getDeckOuterEdge(segment, side, more)` | 橋面連人行道或路肩的最外緣，`getDeckEdge` 只到車道 |
| `getBridgeMarks()` | 多了 `motorway`、`motorwayLink`：分段的 `flags` 是主線還是匝道 |

## 橋面平順（`rules.motorways`）
以前每一點各算各的高度，地圖換 `layer`、地面有土丘的地方就折一下。現在整條線一起算：在「離地夠高、上下交叉夠開」的條件下，找最平順的一條。程式：`src/tile3d/bridges/smoothDecks.ts`，解法在 `solver.ts`。

| 參數 | 預設 | 意思 |
|---|---|---|
| `minRadius` | 400 | 縱向彎的半徑下限（公尺）。每 8 公尺一段，相鄰兩段的坡度最多差 0.02 |
| `leastRadius` | 120 | 下面的地頂上來、短橋兩端太陡時放寬到這裡 |
| `steepest` | 0.06 | 坡度上限，兩端高低差太大時會超過 |
| `reach` | 70 | 比它的六倍短的起伏會被拉平 |
| `sideBySide` | 14 | 兩條主線邊緣相距這麼近、`layer` 相同就同高，越近拉得越緊 |
| `under` | 0.02 | 匝道和主線疊在一起時，匝道低這麼多，兩片不會互相穿出來 |
| `shoulder` | 3 | `isBelow` 往外多算的寬度，路肩下面不長東西 |
| `main`、`links` | `motorway`、`motorway_link` | 哪些路算 |

- 橋的兩端還是落在原來的地方。長橋離地的頭幾公尺改成弧線，最多比以前低 0.7 公尺。
- 跟一般道路共用的點照一般道路的高度；一般道路、步道、吊橋的橋面不變。貼著國道走的人行道照舊跟著國道。
- 兩條路上下交叉時，照 `layer` 誰在上就誰在上，差距不小於 `perLayer`（原本就不到的照原本）。

## 護欄
規則只有一條：護欄沿著路面（含路肩）的邊緣外 `barrierOut` 走。旁邊的路近到兩片路面碰在一起時，兩條併成中間一條；匝道分流、匯入的地方不放。

![機場系統交流道](shots/169/plan-airport.jpg)

| 欄位 | 意思 |
|---|---|
| `kind` | `median` 平面的中央、`outer` 平面的外側、`bridge` 橋上（不分哪一側） |
| `isMedian` | 橋上的也分得出來是不是中央 |
| `isShared` | 兩邊都是車道，一條代表兩條。單面的護欄要做成兩面 |
| `traffic` | 照 `points` 的方向看，車道在右邊是 1、左邊是 -1 |
| `points` | `[x, 高度, z]`。平面的是那一點的地面，橋上的是橋面 |

- **開口**：匝道的車道蓋到主線邊緣的那一段，到兩條車道相距 `nose`（3 公尺）為止；匝道走到一般道路的路口也會開。
- **併成一條**：對向相距 `oneMedian`（6 公尺）內、同向 `oneBetween`（1.5 公尺）內。橋和橋之間是空的，相距 `oneOnBridge`（1.5 公尺）內才併，兩片橋面會加寬到在護欄底下相接；再遠就各有一條。快併在一起時兩條先慢慢靠攏，接點沒有縫。更寬的分隔帶各有一條。
- 上下交叉的路不互相影響。平面對平面一律算同一層；同一層的橋、或並行的，高低差 `level`（3 公尺）內算同一層；不同層又交叉的，0.9 公尺內才算。
- 圖上同一條路畫了兩次時只算一次。
- 圖磚怎麼切、先後順序都不影響結果；隔壁圖磚還沒來的地方先停在邊界，來了再問一次就接上。

## 路肩
`shoulders` 是一側一條，三條線的點一一對應：`road`（現在畫的路面邊緣）、`line`（白邊線的中心）、`edge`（加寬後的路面邊緣）。遊戲在 `road` 和 `edge` 之間鋪柏油。橋上的 `edge` 多出護欄的底座（`barrierOut` 的兩倍），護欄站在橋面上，不會懸空。

- 外側 `outerShoulder` 3 公尺、內側 `innerShoulder` 1 公尺。地圖的路比「車道數 × `laneWidth`（3 公尺）」寬的部分先拿來用，白線往內移；不夠才加寬。
- 旁邊有房子、別的路時縮窄，留 `room`（0.6 公尺）給護欄；每 `taper`（10）公尺最多變 1 公尺，不會突然凸一塊。只有屋頂的建物（收費站那種）不算。
- 遊戲沿路自己生的東西（樹、電線桿）不知道路變寬了，接線時要用 `edge` 避開。

## 量過的
`node docs/motorways/scan.mjs`（2027-01-02 線上地圖，全台 22 處交流道和路段，365 公里車道、495 公里護欄）：

| | 改前 | 改後 |
|---|---|---|
| 相鄰兩段橋面的坡度差，最大 | 0.384 | 0.063 |
| 同上，每一處的 99% 以內 | 0.002～0.163 | 0.000～0.031 |
| 護欄站在同一層的車道上 | | 0 |
| 兩條護欄疊在一起的點 | | 5 |
| 路肩伸進房子 | | 0 |
| 橋面低於地面 0.1 公尺以上 | | 1 段 |

超過 0.02 的多半在短橋：下面的地頂上來，或兩端高低差太大。

`node docs/motorways/same.mjs <前一版的 dist/mapmoor.js>`：不給 `motorways` 時，7 個地方各 25 塊圖磚，橋的全部輸出（分段、哪些上橋、地面留什麼、護欄、站多高）跟 main 逐位元相同。

花多久（雲端容器，15 次的中位數，真手機未測）：

| 25 塊圖磚（約 3×3 公里），毫秒 | 圓山 | 機場系統 |
|---|---|---|
| 橋面（全部道路的橋），改前 | 18.5 | 9.4 |
| 橋面，平順 | 60.6 | 45.3 |
| `getMotorways`，25 塊加起來 | 15.6 | 14.6 |
| `getMotorwayEdges` | 84.5 | 130.3 |

`…InSteps` 每一步大約 1 毫秒，最長 2.3 毫秒，不會卡住一幀。圖磚來來去去時橋面本來就會重算，護欄跟著橋面一起算一次就好，沒有國道的地方幾乎不花時間。

圖用 `node docs/motorways/draw.mjs <資料夾>` 重畫。`test/motorwayEdges.test.ts` 擋著：坡度差上限、並排同高、兩片接平、上下交叉、開口、不重複、跨圖磚、肩寬。
