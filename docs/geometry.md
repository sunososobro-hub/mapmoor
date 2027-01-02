# 幾何的共用底層（D1，#5）

從 Tin `a126801a` 搬來（街道的檔是 `bbac54ef`），道路（D1）、地形（D2）、建物（D3）共用。

## 對外的函式
型別和單位在 `src/roads.d.ts`。只增不改。座標是圖磚西南角起算的 Mercator 公尺（x 往北、z 往東），`scale` 是一公尺等於幾個。

| 函式 | 做什麼 |
|---|---|
| `createMapObjects({map, scale, ground, hasRoadSurface})` | 地圖上的點（樹、長椅、站牌，轉向最近的路）、線（路、鐵軌、圍籬、牆），和路口要鋪的面。`openBarriers` 選填：牆在路穿過的地方開口（見下面「牆、圍籬、樹籬的開口」）。`clearBarriers` 選填：牆離路緣留空地（再下一節） |
| `createRoadSurface({map, scale, materialNumbers})` | 台灣的路面：轉角、路口、標線、分隔島、路緣。`mappedCrossings` 選填：斑馬線照圖上標的位置（見下面「斑馬線照圖上標的位置」） |
| `createStreet({map, x, y, scale, ground, scooterColors, houseWidth, lots, roadSurface, shore, isFace})` | 路邊的東西：人行道、紅線、水溝蓋、電線桿、號誌、樹、盆栽、機車。`isFace` 選填：這些地方不擺（`docs/ground.md`「坡地的房子」）。`settlement`、`village` 選填：見下面「市區、村落、沒有聚落」。`parks` 選填：不擺進公園（`docs/temples-and-parks.md`）。`drainCovers` 選填：見「溝蓋：水泥蓋板和格柵」 |
| `createRoadWalls({map, settlement, scale, getHeights, materialNumbers, material, rules, things})` | 村落靠山側的擋土牆（#162），非同步；沒有就是 null |
| `createLaneGraph({map, scale, drivesLeft})` | 車道圖：每條車道的中心線，路口裡哪條道能接到哪條道（見下面「車道圖」） |
| `createStairs`、`createStairFinder`、`getStairDefaults` | 戶外階梯一階一階，和站在上面多高（見下面「戶外階梯」） |
| `createLaneGraph({…, motorways: {around}})`、`getLaneTilesAround(map)` | 加上國道和匝道；要先問哪幾塊隔壁圖磚（見「國道和匝道」） |
| `packLaneGraph`、`unpackLaneGraph`、`joinLaneGraphs` | 車道圖變成數字陣列傳給別的執行緒；跟隔壁圖磚的車道對上 |
| `layoutParkingLot({outline, holes, gates, kind, angle, …})` | 停車場排格：每格的位置和朝向、車道、分隔島（見下面「停車場排格」） |
| `createPowerlines({map, scale})`、`createBanks({map, scale})` | 地圖上的電塔和電線；溪邊的石頭和姑婆芋 |
| `createRoadSpace`、`createMapRoadSpace`、`movePolesOffRoads`、`keepOffRoads` | 車道淨空，東西不站在路上 |
| `createGroundBuilder({rings, materialNumbers, zIndex, ombb})` | 遊戲自己要鋪在地上的面、線、圍籬，切法跟路一樣 |
| `useEarthworks`、`isCellChanged`、`cutInCell` | 鋪地時依整地切開 |
| `getGroundMaterials`、`getPolygonTools`、`isInTaiwan` | 材質代號清單；面的聯集、外擴（Clipper）；在不在台灣 |

- `createMapObjects`、`createRoadSurface`、`createStreet`、`createPowerlines`、`createBanks` 回傳「一部分圖磚」，用法都一樣：先問 `getRequestedHeightPositions()`，把高度給它的 `callback`，再在 `useEarthworks` 裡叫 `getFeatures()`。
- `map` 是 `createVectorTileReader` 讀出來的圖磚，節點要先轉到上面的座標：`[x, y] = [圖磚邊長 - y, x]`。
- 只收發一般物件和 typed array。`boundingBox` 只有 `min`、`max` 的數字；沒有三角形的那種全是 0。
- `ground` 是 `{materialNumbers, choices}`：每種材質在遊戲裡的編號，和指定給單一物件的材質。
- **正在蓋哪一塊圖磚的整地，只由這裡的 `useEarthworks` 記著**。遊戲自己鋪的地（建物的地面、岸邊）也要經過 `createGroundBuilder` 或 `cutInCell`，不能自己另留一份，不然路和旁邊的地會切得不一樣。
- `getPolygonTools` 用的 Clipper 有 25 KB（gzip）。遊戲要用同樣的東西就跟這裡拿，不要自己再帶一份。

## 車道圖

![四塊真實圖磚的車道和轉彎連線，疊在路面上](shots/112/lanes.jpg)

```js
const graph = map.createLaneGraph({map: tile, scale});          // drivesLeft: true 是靠左行駛
const lane = graph.lanes[0];
const way = graph.connectors[lane.next[0]];                     // 從 lane 接到 graph.lanes[way.to]
```

- **單位全是公尺**，點是 `[往北, 往東]`，從圖磚西南角起算，也就是地圖座標除以 `scale`。只有平面位置，高度由遊戲自己問。
- `lanes`：中心線（照行駛方向）、寬度、路的等級（3 大路、2 街道、1 巷道和車道出入口）。`road` 相同的是同向並排的車道，`index` 從路中間往外數。有停止線時，車道的終點就是停止線的中間；`scooterBox` 是汽車要再往後停幾公尺，讓出機車停等區。
- `connectors`：從一條車道的終點到另一條的起點，中間的點是轉彎曲線。轉角的弧跟路緣同心。
- `junctions`：`roads` 是幾條路相接。1 是死路，2 是車道數改變的地方。
- `turnBoxes`：機車兩段式左轉等待的位置和朝向。只有位置，沒有大小；地圖上沒畫這個格子。`behind` 是它後面那條車道，那條綠燈它就能走。
- **跟地上畫的一致**：停止線在哪、哪條道往哪走只寫在 `src/tile3d/taiwan/approach.ts`，標線和車道圖都問它。
- 幾種情況：
  - 單行道沒有逆向的車道和連線。單行道走到底沒路時，車道的 `next` 是空的。
  - 死路在路底迴轉（`turn: 'back'`）。一般路口不迴轉，除非沒有別的路可走。
  - 箭頭指的方向沒有路能合法開進去時，那條道跟著旁邊的車道走。四塊測試圖磚裡查了 41 個箭頭，有 1 個這樣（台北 54894/28055）。
  - 有箭頭的道，不會轉進箭頭沒說的巷道出入口。
- 不含高速公路和它的匝道，除非開 `motorways`（見下面「國道和匝道」）。也不含沒鋪柏油或水泥的路。

**圖磚邊界**：每個路口只屬於一塊圖磚。車道在邊界切開，`isCutAtEnd`、`isCutAtStart` 是真的那一端就在隔壁接著走：

```js
// offset：從 here 的西南角到 there 的西南角；there 在東邊時是 [0, 圖磚邊長 / scale]
for (const [from, to] of map.joinLaneGraphs(here, there, offset)) { /* here.lanes[from] 接到 there.lanes[to] */ }
```

反方向要對調再問一次。路口緊貼邊界時，車道會越過邊界幾公尺到路口為止。

### 國道和匝道

![匝道離開主線、匯入主線、貼著平面路口，疊在路面上](shots/168/ramps.jpg)

#168。預設不開，不開時輸出跟以前逐位元相同。

```js
const around = await Promise.all(map.getLaneTilesAround(tile).map(async ([dx, dy]) => ({dx, dy, map: await readRoads(x + dx, y + dy)})));
const graph = map.createLaneGraph({map: tile, scale, motorways: {around}});
```

- `around`：隔壁圖磚，`dx` 往東、`dy` 往南，節點轉到**它自己**西南角起算的座標（跟 `map` 一樣）。只用到 `nodes` 的號誌和 `polylines` 的車道路。沒有國道的圖磚 `getLaneTilesAround` 回傳空陣列，不用多讀。
- **為什麼要隔壁**：圖上匝道從主線正中間畫出去，兩條路疊在一起的長度中位數 47 公尺，長的超過 200 公尺；圖磚只多帶 52 公尺。有隔壁時兩邊算出同一個答案。`motorways: true` 也能用，但只看 25 公尺，靠近邊界的匝道會跟主線疊一段。
- 其他參數：`reach`（兩條路最多跟多遠，250 公尺）、`overlap`（路緣還可以疊多少，0.5 公尺）。

多出來的欄位，只有開了才有：

| 在哪 | 欄位 | 意思 |
|---|---|---|
| `lanes` | `motorway` | `'main'` 國道主線、`'ramp'` 匝道。別的路沒有 |
| `lanes`、`connectors` | `givesWay` | 要讓別人先走：匝道匯入的那條，或前面沒有了的車道。車道上有，表示它的每條去路都要讓 |
| `lanes`、`connectors` | `leaves` | 離開主線。車道上有，表示走到底可以選擇離開 |

規則（程式在 `src/tile3d/taiwan/ramps.ts`）：

- **主線的車道照直走**。最靠匝道那一側的車道可以離開，匝道也只接到那一條。匝道在左邊就是最左那條。
- **加減車道**：匝道有自己的一條（2 道加 1 道變 3 道）就不用讓；車道變少時，多的那條併進旁邊並且 `givesWay`；變多時新的從旁邊分出來。每條車道前後都有接。
- **連線的範圍**是從分岔前 12 公尺，到兩條路分開為止，所以分開後的車道不會互相壓到。匯入相反：匝道的車道停在還沒碰到主線的地方，車可以在那裡等。這種連線可以長到 200 多公尺。
- 兩個分岔靠得太近、中間放不下 8 公尺車道的，算同一個路口。連線可以既 `givesWay` 又 `leaves`（匝道進來馬上又出去）。
- 匝道接平面道路：單行、方向差不到 60 度、附近沒有號誌的是匯入；其他照一般路口，有號誌就有 `hasSignals`。
- 上下交叉、圖上沒有共用節點的不相連。圖上把服務道路畫到主線中間的，也不相連。
- 標線（`createRoadSurface`）還是不認得匝道：有匝道的路口，原本畫好的停止線照用；新長出來的路口沒有標線。匝道緊貼停止線的地方，車道終點跟畫的停止線會差一點（全台 11,187 條裡 46 條）。

全台 2,189 塊有國道的圖磚都算過（2027-01-02 的圖）：跨圖磚的 15,169 個切口有 2 個沒接上，是同一處離路口 1 公尺的折角；車道斷頭都是圖上自己斷的（隧道不在圖磚裡）。要接對角的圖磚：17 個切口的下一段在斜對面那一格。測試用其中 20 個交流道，由北到南平均抽（`node docs/lanes/interchanges.mjs` 重抓）。

時間（雲端容器，真手機未測）：開了之後每塊中位數 2.9 毫秒、九成五在 11 毫秒內、最多 55；不開 1.7。讀隔壁圖磚另計。圖用 `node docs/lanes/drawRamps.mjs 輸出.jpg` 重畫。

**傳給別的執行緒**：`const data = map.packLaneGraph(graph); postMessage(data, [data.buffer]);`，另一邊 `map.unpackLaneGraph(data)`。一塊圖磚 38 到 66 KB，位置誤差小於 0.1 公釐。

**花多久**：不叫它就不算，別的函式也不會叫它。雲端容器量的，41 次的中位數，真手機未測：

| 圖磚 | 車道 | 連線 | 車道圖（毫秒） | 對照：同一塊的路面 |
|---|---|---|---|---|
| 斗六 54735/28238 | 277 | 558 | 9.7 | 240 |
| 中壢 54821/28082 | 159 | 286 | 5.7 | 109 |
| 蘆洲 54882/28049 | 302 | 524 | 5.2 | 283 |
| 台北市區 54894/28055 | 266 | 369 | 4.6 | 404 |

第一次叫比較久，最多量到 30 毫秒，建議放在 Worker。

車道、連線、進路口的分法參考 [hxtnv/citygen](https://github.com/hxtnv/citygen)（MIT）的 `laneGraph`，沒有搬它的程式。圖用 `node docs/lanes/draw.mjs 輸出.jpg` 重畫。

## 停車場排格

![長方、60 度、凹的、斜的、中間有房子、機車](shots/112/parking.jpg)

```js
const lot = map.layoutParkingLot({outline, gates: [[30, 0]]});   // 小客車、90 度
for (const {x, z, dx, dz} of lot.bays) { /* 格子中心，和車頭朝內停好時的方向 */ }
```

- 單位是公尺，輸入什麼座標就回什麼座標。角度是格子和車道的夾角，30 到 90 度；尺寸不合理會報錯。
- `outline` 可以是斜的、凹的，方向不限，頭尾重複也可以。`holes` 是場內的房子之類。`gates` 是出入口，放在外框上。
- `bays`：長寬是 `bayWidth`、`bayDepth`。`aisles`：車道中心線和寬度，彼此相接，從出入口通得到每一條。`islands`：車格排兩端的分隔島，頭尾重複的外框。
- 沿最長的邊排和橫著排都試，取格數多的。排不下、或出入口進不去，就全部回空的。不給出入口時，只保證格子彼此通得到。
- 斜格的朝向照「一條車道去、下一條回」排，車道仍是雙向的寬度。

| 預設值 | 小客車 | 機車 | 出處 |
|---|---|---|---|
| 格子 寬×長 | 2.5×5.5 | 0.9×2.2 | 小客車：[建築技術規則建築設計施工編](https://www.nlma.gov.tw/uploads/files/ebe2a244d126881f2dbf1f9095bec02b.pdf)第 60 條。機車：[臺北市建築物附設停車空間設計指導原則](https://laws.gov.taipei/law/LawSearch/LawExport/FL096524?type=0)第六點 |
| 車道寬 | 6，60 度以下 5.5 | 2 | 小客車：同上第 61 條（超過 60 度的格前留深 6 公尺；雙車道 5.5 公尺）。機車：估（指導原則只要求機車道 1.2 公尺以上，沒說格前要留多少） |
| 分隔島長 | 1.2 | 0 | 估 |

- 跟 `bayPad.ts` 沒有合併：那支只算「路邊一格機車底下要鋪多大的柏油」，不排格子；停車場整塊已經是柏油，用不到。路邊的機車格是 0.8×2 公尺，跟著已經畫在地上的線走，沒有改。
- 一塊 60×36 公尺（80 格）約 15 毫秒，120×90 公尺（428 格）約 43 毫秒（雲端容器，21 次的中位數，真手機未測）。不叫它就不算，建議放在 Worker。

排法參考 [hxtnv/citygen](https://github.com/hxtnv/citygen)（MIT）的 `layoutLot`，沒有搬它的程式。圖用 `node docs/lanes/drawParking.mjs 輸出.jpg` 重畫。

## 路邊誰在哪裡：水溝蓋、紅線、白線

下面是猜的規則。有縣市圖資的地方（台北市）照圖資畫，有路緣石的漆在石頭上：[`kerb-paint.md`](kerb-paint.md)。

#153。全部從路緣往路中間算，單位公尺。程式在 `src/tile3d/taiwan/roadEdge.ts`，後一個由前一個推出來，不寫死：

| 東西 | 佔的範圍 | 怎麼來的 |
|---|---|---|
| 水溝蓋 | 0～0.45 | `gutters.ts` `GutterWidth` |
| 紅線 | 0.475～0.595 | `getRedLineInset`：水溝蓋寬＋`RedLineGap` 0.025＋`RedLineWidth` 0.12 的一半。水溝蓋加寬，紅線跟著往內移 |
| 白色路邊線 | 0.625～0.775 | 遊戲畫的，位置在 `getEdgeLine`：中心 `EdgeLineInset` 0.7、寬 `EdgeLineWidth` 0.15 |
| 停止線、機車停等區的外緣 | 0.2；旁邊有水溝蓋或紅線時 0.625 | `junctionPaint.ts` `StopInset`、`ClearInset` |

![左改前、右改後：直線、斑馬線、兩個路口圓角（WebGPU）](shots/153/before-after.jpg)

![左改前、右改後：水溝蓋到彎就停，紅線照原來的位置順著過去](shots/153/no-covers.jpg)

WebGL2 一樣：[對照圖](shots/153/webgl2.jpg)。

規則：

- **漆不蓋格柵。** 水溝蓋用 `ZIndexMap.DrainCover`（32），在 `RoadPaint`（31）上面；斑馬線的最外一條碰到水溝蓋時，由水溝蓋蓋住。路中間的圓形人孔蓋照舊在 `Drain`（30）。
- **紅線全台同一個位置**，不管那一段有沒有水溝蓋，所以不會左右跳。
- 水溝蓋和路緣不平行的地方（路寬變化、彎的內側、路口圓角）會碰到紅線，那一段不鋪水溝蓋。
- 紅線碰到白漆就斷開：斑馬線整個寬度、機車格、還是碰得到的停止線和箭頭，和車道比較窄或兩條路疊在一起時的白色路邊線。剩不到 0.5 公尺的也不畫。
- 紅線離路緣比較遠，路緣上 1.5 公分以內的小階、比這段距離短的碎段要先去掉再往內移（`redLines.ts` `moveIn`），不然旁邊會多出一小截。
- 停止線和停等區只在真的有水溝蓋或紅線的那一側縮進來，別的地方照舊。
- **順序**：所有部分先問高度，再叫 `getFeatures()`。`createStreet` 在問高度時才知道水溝蓋在哪，那時用 `clearEdges` 告訴 `createRoadSurface`。

國道標記（tin-apocalypse#1443）：`createMapObjects`、`getRoadBridges` 加 `markMotorways: true`，`motorway`、`motorway_link`（平面、橋面、匝道）的 U 就是負的，別的路都是正的。照原本的算法讀，`floor(floor(U / 3) / 81)` 平常是 0～15（種子 0～7，沒有中線再加 8），國道是 −1（沒有中線是 −2）；車道數照舊讀得出來（餘數要取正的）。路的位置、材質代號、`V` 都不變；不開選項時輸出逐位元相同。國道沒有自己的種子。用負數是因為 U 越大，浮點數小數點後剩的位數越少：試過放在 16，U 到 3,900，近看白線邊緣就變鋸齒。

遊戲畫白色路邊線要注意：`getRoadUV` 的 U 兩側各內縮 0.15 公尺，而且不管路多寬，一條車道都當 3 公尺。用 U 算「離路邊」要加回 0.15，不然線會偏外、壓到紅線。單線的路寬 4 公尺，線本來就比較裡面。

擋回頭：`test/drains.test.ts` 把四塊真圖磚拼好的地面拿來量，看得到的漆疊在水溝蓋上要是 0。單獨看：`node test/paintOnDrains.mjs [圖磚 …] [--dist=另一份 dist] [--tiles=圖磚資料夾]`。

六塊真圖磚（斗六兩塊、中壢、蘆洲、淡水河邊、台北市區；2027-01-02）：

| | 改前 | 改後 |
|---|---|---|
| 紅線漆在水溝蓋上，看得到的 | 9,744 公尺 | 0 |
| 白漆在水溝蓋上，看得到的 | 41.4 平方公尺 | 0 |
| 紅線疊在斑馬線、停止線上 | 7.1 平方公尺 | 0 |
| 紅線全長 | 10,676 公尺 | 10,334 公尺 |
| 水溝蓋全長（面積除以寬） | 37,622 公尺 | 37,450 公尺 |

紅線少的 3% 都在斑馬線旁，斷開了；經過停止線和停等區時不斷。

## 溝蓋：水泥蓋板和格柵（#196）

`createStreet` 的 `drainCovers: true`（或一份要改的數字）：溝蓋不再整條都是鐵格柵。不給就跟以前逐位元相同。位置、寬度、哪裡沒有溝蓋都不變，紅線、白線、停止線不動。圖上沒有標溝蓋的樣式，以下是規則，數字是工程常識的起始值，不是量測值。程式在 `src/tile3d/taiwan/drainCovers.ts`。

| 哪裡 | 鋪什麼 | 材質代號 |
|---|---|---|
| 平常 | 水泥蓋板，三種舊化輪流（`shares`），起始的那一片也換，看不出重複 | `drain_cover` |
| 每 6 公尺左右（`spacing`，差兩成 `jitter`） | 單片格柵 | `drain_inlet` |
| 路口前一片的位置、斑馬線前、路的低點 | 一定有一片。斑馬線白條旁邊不放；離路口 12 公尺內的斑馬線只放離路口遠的那一側，路段中間的兩側都放 | `drain_inlet` |
| 低窪處（兩邊 40 公尺內都高 0.5 公尺以上，`hollow`）6 公尺；停車場的車道口兩側各 3 公尺 | 整條格柵 | `drain_grate` |

- **停車場車道口**：`service` 道路從街上接進圖上的停車場，60 公尺內。圖磚沒有地下道、地下停車場入口的資料，判不出來就走平常的。
- **低點**用問高度那一輪的答案（沿溝每 5 公尺一點），所以開了選項會多問一些高度。比兩邊低 0.2 公尺（`dip`）就算。
- **彎道和被圖切成兩段的同一條路**：間距接著算，格柵不跨在轉折上。短於 2 公尺的不放格柵。
- **圖磚接縫**：溝蓋鋪到邊界為止（以前最多短 2 公尺），蓋板從邊界開始數，邊界兩邊各留半個間距，所以接起來還是 6 公尺左右。隔壁圖磚不用問。
- **貼圖**：U、V 照 meshmoor `base/textures/road/drain_covers_*` 排：一張橫排四條（三條水泥、一條格柵），沿路 2 公尺四片。換成別張圖就改 `sheet`。遊戲沒給 `drain_cover`、`drain_inlet` 編號時用 `drain_grate` 的，三種共用一張圖就好。
- 三種都算占位表的 `drainGrate`，不長草。
- 參數：`getDrainCoverDefaults()`。共用的：`getGutterPieces`（溝蓋每一段屬於哪條路哪一側、從幾公尺到幾公尺）。

![左改前、右改後；由上到下：大路、窄巷、路口、低窪處的整條格柵（WebGPU）](shots/196/before-after.jpg)

WebGL2 一樣：[圖](shots/196/webgl2.jpg)。

量真地圖：`NODE_USE_ENV_PROXY=1 node docs/196/covers.mjs`（線上圖磚和真高度，每處 9 塊，2027-01-02）。「路邊」是 `createStreet` 一塊圖磚的時間，雲端容器，非手機。

| 地方 | 溝蓋全長 m | 水泥 | 單片格柵 | 整條格柵 | 平均幾公尺一片 | 貼地三角形 前→後 | 路邊 ms 前→後 |
|---|---|---|---|---|---|---|---|
| 台北 101 | 48592 | 91.1% | 8.7% | 0.2% | 5.7 | 84122 → 119649 | 685 → 638 |
| 蘆洲 | 36507 | 91.1% | 8.8% | 0.1% | 5.7 | 93147 → 120069 | 387 → 423 |
| 中壢 | 31445 | 91.1% | 8.7% | 0.2% | 5.8 | 85668 → 108491 | 414 → 456 |
| 台中西區 | 77814 | 91.0% | 8.8% | 0.1% | 5.6 | 127264 → 185025 | 719 → 834 |
| 斗六 | 65737 | 91.1% | 8.8% | 0.1% | 5.7 | 93083 → 141550 | 360 → 450 |
| 台南中西區 | 61785 | 91.2% | 8.7% | 0.1% | 5.8 | 151999 → 196857 | 799 → 870 |
| 高雄新興 | 99679 | 91.1% | 8.8% | 0.1% | 5.7 | 135606 → 208563 | 558 → 723 |
| 基隆 | 36009 | 91.0% | 8.7% | 0.3% | 5.7 | 67651 → 93802 | 369 → 449 |
| 九份（村落） | 0 | － | － | － | － | 6346 → 6346 | 107 → 106 |

整條格柵佔全部：0.1%
## 斑馬線照圖上標的位置

#172。不開就全部用規則猜：有紅綠燈的路口每個進口都畫，三條以上大路交會也畫，巷子接大路畫巷口。

```js
const reader = map.createVectorTileReader(fetchTile, {extras: ['crossings']});      // 圖磚的 crossing 圖層，docs/vector.md
// tile.crossings 的節點跟其他節點一樣要先轉座標：[x, y] = [圖磚邊長 - y, x]
map.createRoadSurface({map: tile, scale, materialNumbers, mappedCrossings: true});
map.createLaneGraph({map: tile, scale, mappedCrossings: true});                     // 兩邊要給一樣的，車道才會停在畫出來的停止線
map.createRoadSurface({map: tile, scale, materialNumbers, mappedCrossings: {leastShare: 0}});   // 只改一個數字
```

![同位置前後對照](shots/172/before-after.jpg)

判斷全部在 `src/tile3d/taiwan/mappedCrossings.ts`，標線和車道圖都問它。全台通用，不寫地點。

| 情況 | 怎麼做 |
|---|---|
| 沒開選項、圖磚沒有這一層、這一塊沒有任何一點 | 跟以前完全一樣 |
| 點離最近的鋪面路中線超過 `onRoad` | 不在路上，不管它 |
| 離路口邊 `junctionReach` 以內 | 算那個路口的進口：斑馬線畫在標的位置，停止線、機車停等區、箭頭照原來的距離跟在後面。壓到橫的那條路就往外移到不壓 |
| 更遠，或在直行的路上 | 路段中間：斑馬線，兩邊各一條停止線（只畫來車那半邊；單行道一條），車道線在這裡斷開 |
| 兩條斑馬線中間停不下一台車（停止線後不到 5 公尺） | 中間不畫停止線 |
| 方向 | 照穿過那一點的步道；沒有步道而分隔道路的另一半也有標，照兩點的連線；都沒有就垂直。斜超過 `greatestSkew` 轉回垂直。線條一直順著車道，只是整排斜過去 |
| `crossing=no`／`unmarked`／`informal`，或 `crossing:markings=no`／`surface` | 不畫，也不猜。兩個標籤衝突時信 `crossing:markings` |
| 只有 `highway=crossing`，沒說有沒有漆 | 街道以上（`unsaidRank`）當作有；車道出入口當作沒有，那多半只是人行道經過 |
| 路口標了一部分 | 沒標的進口不猜，停止線照舊留著。標的不到 `leastShare` 才當作沒標完，其他照規則補 |
| 分隔島兩側各標一點 | 兩半各畫自己那一半，排成一直線；兩半的路畫得重疊時，重疊的線條只畫一次。同一條線上相距 `samePlace` 以內的兩點合成中間一條 |
| 標在車道出入口（`service`） | 只畫斑馬線，不畫停止線 |
| 線條的一端不在鋪面上 | 那一條不畫 |

| 參數 | 預設 | 為什麼 |
|---|---|---|
| `onRoad` | 1.5 公尺 | 樣本裡在路上的點離中線都是 0，不在路上的都超過 3 |
| `junctionReach` | 25 公尺 | 有紅綠燈的路口，點離路口邊連續分布到 26 公尺，再來要到 32 公尺才有 |
| `samePlace` | 5 公尺 | 斑馬線長 3 公尺，再近就疊在一起 |
| `greatestSkew` | 30 度 | 量得到角度的 462 處裡，454 處在這以內 |
| `leastShare` | 0.3 | 見下面 |
| `unsaidRank` | 2（街道） | 3 大路、2 街道、1 車道出入口 |

**只標了一部分的路口**：樣本裡照規則會畫斑馬線的路口 131 個，全標 33、標一部分 31、都沒標 67。有標的 203 個進口全部連著步道；標一部分的路口裡，沒標的 83 個進口有 80 個沒有步道穿過。畫的人是連步道一起畫的，所以沒標多半是真的沒有，不補。只有標不到三成的（四岔路口只標一處）像是還沒畫完，其他照規則補。三岔路口標一處是三分之一，算標完。這是推論，沒有拿空照圖核對。

**跨圖磚**：點和路都多帶界外約 53 公尺，兩塊看到同一個路口、同一些點，算出來一樣。例外：好幾個路口靠得很近、算成同一個，而且伸出界外超過這段距離。

**沒有做的**：車道圖在路段中間的斑馬線不斷開，遊戲的車不會自己停；路邊的機車、盆栽也不會讓開路段中間的斑馬線。

**掃描**（2027-01-02；新地圖還沒上線，樣本是 OpenStreetMap 官方 API 的資料，用 `docs/crossings/fromOsm.mjs` 做成假圖磚。跟線上四塊真圖磚比過，標線和停止線的數量相同）。台北 2 塊、台南 2、台中 2，高雄、虎尾、新竹、楊梅、蘆洲、花蓮各 1：

| 12 塊合計 | |
|---|---|
| 圖上的點 | 307（明講沒有漆 5） |
| 照圖畫 | 293：路口 226、路段中間 67。其中 1 處在路的盡頭放不下 |
| 用規則猜的 | 205 排（改前全部是猜的，464 排；沒有標的路口照舊） |
| 改前多畫 | 55 個進口：規則會畫，圖上沒有 |
| 改前少畫 | 94 處：圖上有，12 公尺內沒有畫 |
| 線條疊在別條上、伸出路面 | 0、0 |
| 看得到的白漆壓在水溝蓋上（有標的 10 塊） | 0 |
| 同一個地方錯開半塊圖磚切兩次 | 3,750 條斑馬線條和停止線全部一樣 |
| `createRoadSurface` 一塊的時間 | 256.3 → 260.0 毫秒（雲端容器，真手機未測） |

重跑：`node docs/crossings/scan.mjs <放 x_y.pbf 的資料夾>`；畫圖：`node docs/crossings/draw.mjs`（用法在檔頭）；水溝蓋：`node test/paintOnDrains.mjs 圖磚 --tiles=資料夾 --crossings`。

`test/crossings.test.ts` 擋著：路口、路段中間、明講沒有、分隔島、只標一部分、跨圖磚、方向、沒開時不變，和高雄一塊真的地方 69 處。


## 市區、村落、沒有聚落（#162）

路邊有什麼，全部問同一個答案：這裡是市區（`town`）、村落（`village`）還是沒有聚落（`none`）。程式在 `src/settlement.ts`，不帶地名。

```js
const own = getSurroundings(map);                                   // 改動 map 之前，跟 typeLines 用同一份
const asked = getSettlementTilesToAsk(own, tileY, {rules, getRegion});  // 市區中間是空的
const settlement = getSettlement({own, tileY, rules, getRegion, around: asked 的那幾塊});
settlement.getAt(x, z, {sidewalk, landuse});                        // 'town'、'village'、'none'
createStreet({…, settlement, village});                             // 不給 settlement：全部當市區，輸出完全相同
createPowerlines({map, scale, settlement, village});
await createRoadWalls({map, settlement, scale, getHeights, materialNumbers, rules, things});
```

**依序看，前面有答案就停**（數字都在 `getSettlementDefaults()`，用 `rules` 改）：

| 順序 | 看什麼 | 預設 |
|---|---|---|
| 1 | 圖上說這條路有人行道、沒有人行道 | 有 → 市區；沒有 → 村落 |
| 2 | 圖上的土地用途 | `commercial`、`retail`、`industrial` → 市區。`residential` 不算答案：小村也這樣標 |
| 3 | 400 公尺內的街道長度和房子佔地 | 每平方公里 12 公里的街、12% 的地蓋了房子算滿；分數是兩者相乘開根號，0.65 起是市區。離市區 150 公尺內也算，所以河邊、公園邊的街照舊 |
| 4 | 遊戲給的行政區類型（`getRegion`） | 只移動 3 的門檻：區、市 -0.05，鄉 +0.05 |
| 其他 | 150 公尺內有 5 棟房子 | 是 → 村落，不是 → 沒有聚落 |

- 「有人行道」現在就讀得到（`createStreet` 自己帶）。「沒有人行道」和土地用途等 #155 的新圖磚，先留好接口。
- **跨圖磚一樣**：每塊只數自己方格內的路和房子，記在全台共用的 70 公尺格子上，最遠看到隔壁一塊。讀不到的鄰居當成空地。
- **市區不用多讀圖磚**：鄰居只會讓分數變高，所以自己這塊就夠的地方不問；整塊自己就有 0.95 分的，整塊都是市區（`fullTile`）。
- **不會一段一段跳**：格子之間平順過渡；同一條路上短於 60 公尺又變回來的不算（`village.steady`）。碰到圖磚邊的短段留著，因為隔壁看不到它多長。

實測（2027-01-02，`docs/162/judge.mjs`，47 處各 3 × 3 塊）：23 個市區正中間都是市區，蘆洲、台北 101、台南中西區的路 100% 是市區；路過接縫 2,500 處，兩邊答案全部相同；6,354 段路有 95.8% 從頭到尾一種，1.2% 變兩次以上（多半是村落和沒有聚落之間）。每塊判定平均 1.6 ms（雲端容器，真手機未測）。開了選項之後，蘆洲、台南中西區各 9 塊的路邊逐位元相同；台北 101 是 8／9，差的是象山步道口一條 `service`（`docs/162/streets.mjs`）。

判得不合直覺的：
- 瑞穗街上、小琉球白沙是市區（街密、房子密，鄉公所那條街本來就可以是）；九份老街、烏來老街、墾丁街是村落（街少、房子佔地小），要改就等圖上的 `landuse` 或人行道標籤。
- 蘭嶼紅頭圖上幾乎沒有房子，所以是「沒有聚落」。

### 村落和沒有聚落的路邊

![綠島南寮環島公路，左改前、右改後](shots/162/nanliao.jpg)

| 東西 | 市區 | 村落 | 沒有聚落 |
|---|---|---|---|
| 地磚人行道 | 照 `sidewalks.ts` | 只有圖上標的 | 同左 |
| 路邊 | 人行道或 1.4 公尺路肩 | 原本會鋪的地方改成 0.5 公尺水泥（`shoulder`） | 土 |
| 房子前的水泥 | 12～14 公尺內 | 8 公尺內（`yardReach`），不鋪地磚 | 同左 |
| 紅線、格柵水溝蓋、路緣石 | 有 | 沒有 | 沒有 |
| 電線桿 | `utilityPole`，每 30 公尺 | `plainPole`，平均 34 公尺、差兩成；12% 是 `plainPoleTransformer`；高低差 4%，一半轉向另一邊歪 | 同左 |
| 路燈 | 有鋪面就有 | 一半（`lamps`） | 沒有 |
| 變電箱、郵筒 | 有 | 沒有 | 沒有 |

圖上標了位置的電線桿位置不動，在村落換成素面的。數字在 `getVillageDefaults()`，用 `village` 改。遊戲要先有 `plainPole`、`plainPoleTransformer` 的模型才傳 `settlement`；電線掛點跟 `utilityPole` 相同。

### 靠山的擋土牆

`createRoadWalls`（`src/tile3d/taiwan/roadWalls.ts`）：村落的路，從路邊往外 10 公尺平均每公尺升 0.3 以上的那一側，離路邊 0.95 公尺立一道直的牆。

- **地形不動**：路邊 3.5 公尺本來就是平的，再斜上去；牆立在斜坡前面，牆頂往後鋪一條長草的平台，接到坡上一樣高的地方，最深 6 公尺。牆高就是那裡的坡高，0.8～3 公尺，再高的由坡接著上去。
- **不擋**：路口、步道、樓梯、鐵路、水溝、圍牆、鋪面、房子前 12 公尺（要走得到門口）、已經站著東西的地方（`things`）。短於 6 公尺的不做。
- 回傳 `walls`（格式同 `createSeaWalls`，放進同一批，不多一次繪製）、`faces`（擋路的線）、`ledges`（站得上去的三角形）、`plants`（牆頂的草叢）。三個都要接，不然會看得到卻走得進去。
- 沒有沿用坡地房子的切面（#120）：那是斜的，最細的格子 2.4 公尺，做不出貼著路邊的直牆。每公尺升 0.9 以上的坡，遊戲照舊畫成水泥護坡，跟牆接在一起。

## 牆、圍籬、樹籬的開口

OSM 的圍牆沿著整塊地畫一圈，大門只是牆線上的一個點。照線整段立牆，進出的路就直接撞牆（#156）。

```js
map.createMapObjects({map: tile, scale, ground, openBarriers: true});   // 不給就跟以前一樣，整段立起來
map.createMapObjects({map: tile, scale, ground, openBarriers: {room: 0.6, isLowBridge: line => !bridges.isRaised(line)}});
```

![同位置同角度，左改前、右改後](shots/156/gates.jpg)

<sub>遊戲畫面（WebGPU，軟體繪圖）：綠島發電廠 22.66150, 121.47408、斗六一間學校 23.71507, 120.52832、中壢一處廠房 24.96654, 121.24320。零星的草、車、屋頂是載入先後不同。地圖 © OpenStreetMap contributors。</sub>

規則全台通用，不寫地點；下表的數字都是 `openBarriers` 的參數，不給就用括號裡的預設。程式：`src/tile3d/barrierGaps.ts`。只動 `barrier` 的線（`fence`、`wall`、`hedge`）；高度、材質、貼圖不變，海堤（`wall=seawall`）不歸它管，照 `createSeaWalls` 自己的規則。

| 情況 | 怎麼做 |
|---|---|
| 車道、步道（含階梯）、自行車道的中線跟牆線相交 | 開口＝路面蓋到的那一段，兩側各留 `room`（0.6 公尺）。斜著穿過自然比較長：直路就是（半個路寬＋`room`）÷ 交角的正弦 |
| 穿過之後才轉彎，沿著牆內側走 | 只開穿過的那一段；跟牆夾角小於 20 度（`leastAngle`）的路段不再延長開口 |
| 路的端點停在牆上 | 算相交。圖磚座標有取整，差 0.3 個地圖單位以內都算（`Touch`） |
| 路貼著牆平行走，或在牆線上左右晃 | 不開：交角小於 10 度（`leastCrossing`）不算穿過 |
| 橋、高架 | 不開，照圖磚 `bridge` 圖層認。遊戲把短橋畫在地上的，用 `isLowBridge` 說哪些照樣開 |
| 隧道、地下道、涵管 | 隧道和地下道本來就不在圖磚裡；水路、鐵軌不算路 |
| 只有一側有的人行道 | 只有那一側多開 |
| 兩個開口中間剩不到 1 公尺（`leastPiece`） | 那一小段不做。本來就短、沒被剪的牆照舊 |
| 牆線繞一圈，大門就在線的起點 | 開口跨過起點，兩邊都開 |

- 每一段剩下的牆各自做成一件，所以切口兩端有端面，不會看到空心。圍籬是一片薄的，沒有厚度。
- 沒有被穿過的牆用原本的線，輸出逐位元相同；不給 `openBarriers` 時全部相同。
- **圖磚邊界**：每塊圖磚只看自己的線，圖磚多帶 64/4096（約 8.8 公尺）的邊，兩邊看到同一個相交點，算出來就一樣。例外：相交點在界外超過 8.8 公尺、開口又寬到會伸進來（直角時路寬要 16 公尺以上），看不到的那塊不會開。下面的樣本沒有遇到。
- **標大門的點還沒進圖磚**，所以只留缺口，不放門。

**掃描**（`node docs/barriers/scan.mjs <放 x_y.pbf 的資料夾>`）：2027-01-02 線上地圖 1,938 塊圖磚，台灣 26 處市區、港口、離島，4,325 條牆線（同一條牆在兩塊圖磚裡算兩條）：

| 路的中線撞到牆 | 改前 | 改後 |
|---|---|---|
| 穿過去（10 度以上） | 1,274 | 0 |
| 貼著牆走（不到 10 度） | 43 | 42 |
| 橋上的路（沒給 `isLowBridge`） | 195 | 185（同一個地方也有地上的路） |

跨過圖磚邊界的牆線 998 處，兩邊的開口都對得上。剪 1,938 塊一共 0.9 秒（雲端容器，真手機未測）。牆跟路平行、壓在路面邊上的，由下一節處理。

`test/barrierGaps.test.ts` 擋著：角度、端點、平行、橋、跨圖磚邊界、一條牆多個開口、端面，和本庫所有真圖磚「路的中線不撞牆」。

## 牆、圍籬、樹籬離路面留空地

OSM 的牆和路都只是線，路寬多半照等級推，所以很多牆貼著柏油，甚至站在路面上（#195）。

```js
map.createMapObjects({map: tile, scale, ground, openBarriers: true, clearBarriers: {roadCorners: surface.shape.corners}});
```

`map.areas` 要帶房子和水域，不然牆會移進去。不給 `clearBarriers` 就跟以前逐位元相同。程式：`src/tile3d/barrierRoom.ts` 和 `src/tile3d/barriers/`。規則全台通用，不寫地點；下表的數字都是參數（`getBarrierRoomDefaults()`）。

![兩個驗收點，左改前、右改後](shots/195/before-after.jpg)

<sub>遊戲畫面（WebGPU，軟體繪圖），由上到下 `way/338598196`、`way/338598198`、同一圈牆的路口轉角。本來就離得夠遠的不變：[對照圖](shots/195/unchanged.jpg)（左上角的貼圖還在載入，牆的位置相同）。雲霧每次不同。地圖 © OpenStreetMap contributors。</sub>

| 情況 | 怎麼做 |
|---|---|
| 牆跟路同方向（夾角 45 度內，`sameWay`） | 朝路的那一面離路緣 `room`（1 公尺）；不夠就往遠離路的方向移，夠的不動 |
| 只有一段不夠 | 沿著牆每公尺最多偏 10 公分（`bend`），慢慢移出去、慢慢回來 |
| 轉角（超過 30 度，`corner`） | 兩邊各移各的，新轉角是兩條新線的交點；頂在牆邊的另一道牆跟著伸長或縮短 |
| 路口圓角（`roadCorners`） | 牆角碰到圓弧就切成斜角 |
| 背後是房子、水、鐵路、步道 | 移到碰到為止；還不夠就把牆變薄，最薄 0.2 公尺（`thinnest`）。房子旁的過渡比較陡 |
| 兩側都有路 | 站在中間，空地不夠就變薄 |
| 要移超過 4.5 公尺（`most`，6 公尺路的正中央是 4.4） | 最多移這麼多；超過的列在 `barrierRoom.over`（OSM 編號、長度、要移多遠） |
| 移完還壓在路面上 | 那一段不立，剩下不到 1 公尺的碎段也不立 |
| 有路穿過的地方 | 不推；先讓位再開口（`openBarriers`），門跟著牆走 |
| 橋上的路 | 不推，用 `isLowBridge` 說哪些其實在地上 |
| 不該動的牆 | `isMovable` 回 `false`（例如大排邊的矮牆）。海堤本來就不歸它管 |

- **空出來的地**鋪水泥，跟路肩同一個材質，疊在田、草地上面，在路、人行道、步道下面（z 10.5）。
- **圖磚邊界**：每塊圖磚只把牆蓋到自己的邊界，界外那段由隔壁接。過界那一點的位移只看沿牆前後 7 公尺，兩邊都看得到，所以算出來一樣；只在某一邊看得到的東西，從邊界起再慢慢過渡。例外：牆貼著圖磚邊界平行走，而路在界外 8.8 公尺以外，看不到的那塊不會讓。
- 回傳多一個 `barrierRoom`：移了、變薄、沒立的公尺數，超過上限的清單，和移動後的牆線 `barriers`。`createRoadWalls` 的 `map` 要用這份牆線，才不會跟移過來的牆疊在一起。

**量測**（`node docs/barriers/room.mjs <放 x_y.pbf 的資料夾>`，2027-01-02 線上地圖，各 3 × 3 塊，單位公尺；「平行」＝跟路夾 20 度內）：

| | 牆長 | 平行、壓在路面上 | 平行、離路緣不到 0.8 | 變薄 | 沒立 |
|---|---|---|---|---|---|
| 石牌站（x 54888～54890、y 28041～28043） | 6,381 | 343 → 0 | 267 → 56 | 117 | 4 |
| 市區：台南東區（54653, 28464） | 2,801 | 242 → 0 | 160 → 5 | 74 | 56 |
| 鄉鎮：埔里（54789, 28272） | 1,420 | 175 → 0 | 53 → 0 | 14 | 0 |
| 工業區：中壢（54839, 28071） | 11,388 | 351 → 0 | 809 → 159 | 699 | 26 |
| 離島：馬公（54535, 28351） | 5,706 | 422 → 0 | 189 → 49 | 88 | 17 |

- 還不到 0.8 公尺的，是背後有房子，或站在兩條路中間（中壢主要是分向的牆）。
- `way/338598196`：123 → 0；`way/338598198`：102 → 0。
- 45 處過界的牆，兩邊差最多 5 公分。
- `createMapObjects` 每塊多花（雲端容器，熱機後中位數）：石牌 16 ms、中壢 15 ms、馬公 10 ms、埔里 4 ms。真手機未測。

`test/barrierRoom.test.ts` 擋著：平行、斜著靠近、轉角、路口圓角、兩側都有路、背後是房子或水或鐵路、大門、上限、牆接牆、橋、補的地面、60 組跨圖磚接縫，和本庫所有真圖磚「跟路平行的牆不站在路面上」。

## 戶外階梯

`highway=steps` 做成一階一階（#174）。不叫 `createStairs` 就跟以前一樣，是一條貼地的步道；叫了也不動別的東西：地形、步道、房子的輸出都不變，只多一塊立體的階梯。

```js
const {steps, stands} = await map.createStairs({
  map: {polylines, areas},            // 不含上了橋的線；areas 是有畫的房子
  scale, ground, getHeights,          // 整地之後的高度（公尺）
  heightScale,                        // 選填：遊戲問地面高度時一公尺等於幾個單位（跟 scale 不同才要給，山上會差幾公分）
  lots, houseSize,                    // 選填：零件屋在哪、多大
  rules: {width: 1.8}                 // 選填：要改的數字
});
const find = map.createStairFinder(stands);   // find(x, z)：站在第幾階、多高；旁邊是 null
```

全台同一套規則，不寫地點。數字都是 `rules` 的參數，預設用 `getStairDefaults()` 看：

| 情況 | 怎麼做 | 參數（預設，公尺） |
|---|---|---|
| 階數 | 照實際高低差除以階高，平均分；圖磚有 `stepCount` 就用那個數（算出來的階高太誇張時不用） | `rise` 0.16 |
| 寬度 | 圖上有標用標的，沒有用預設；兩側各加一條收邊 | `width` 1.8、`curb` 0.18、`curbHeight` 0.08 |
| 坡陡 | 整段都是階，階深跟著坡走 | `tread` 0.3 |
| 更陡（路切出來的邊坡） | 階深縮短、階高改用 `steepRise`；再陡就不做，留步道 | `steepTread` 0.2、`leastTread` 0.14、`steepRise` 0.2、`leastOver` 0.45 |
| 坡緩，一階會長過 0.7 公尺 | 幾階一組，中間是平台 | `longTread` 0.7、`group` 3 |
| 幾乎沒高低差 | 那一段保持步道；整條都平就整條不做 | `leastSlope` 0.07、`flatLength` 6、`leastClimb` 0.3 |
| 上上下下 | 在最高、最低處分開做；小於 0.5 公尺的起伏直接跨過去 | `dip` 0.5 |
| 轉彎 | 中線修成圓角，踏面跟著轉，不會疊在一起 | |
| 接馬路 | 停在路面外，有人行道的停在人行道外；地面高度接得起來 | `toRoad` 0.3 |
| 別的步道從中間接進來 | 階梯在那一點回到地面高度 | |
| 靠著房子 | 變窄，留一條縫；剩不到 0.9 公尺就斷開，不進房子 | `toHouse` 0.04、`leastWidth` 0.9 |
| 一側是高起來的坡 | 那一側收窄，不然整條要墊到坡上那麼高 | `bank` 0.6 |
| 材質 | `surface` 標籤 → 離房子 25 公尺內用 `concrete`，其他用 `cobblestone`（石板）；`ground.choices` 指定的優先 | `townReach` 25 |

- **為什麼不動地形**：地面最細的格子 2.4 公尺，比階梯寬，整地會牽到兩旁的房子和路。所以每一階放在寬度內最高的地面上（再高 `lift` 0.03），兩側的收邊往下收進坡裡（到地面下 `foot` 0.5）：地不會從階梯冒出來，低的一側是一道矮擋土牆，不懸空。
- **看到的和踩到的是同一份**：`stands` 就是畫出來的踏面，人、殭屍、車都問它。要平順由遊戲把腳的高度緩一下。
- **遠處**：`steps.far` 是空的，只剩底下那條步道的面。
- **跨圖磚**：在邊界切開，兩邊都在那一點回到地面高度，差不到一階。
- **地下和室內的不做**：`descriptor.isUnderground`。現在的圖磚沒有 `tunnel`、`indoor`、`level`、`step_count`，讀的那一側已經接好，以後圖磚帶了就生效；隧道本來就不在圖磚裡，捷運站裡的階梯在平地上，照「幾乎沒高低差」留成步道。
- 扶手沒有做。
- 找過現成的：沒有套件做「沿著地形長出階梯」，自己寫；接線頭用水溝那支的 `joinLines`。
- 程式：`src/tile3d/stairs/`。`flights.ts` 只管側面（階在哪、多高），`stairLine.ts` 只管平面（圓角、寬度、在哪斷開），`stairGeometry.ts` 做三角形，`stairs.ts` 組起來，`rules.ts` 是數字。

**掃描**（`NODE_USE_ENV_PROXY=1 node docs/stairs/scan.mjs ../tin-apocalypse`，線上圖磚和真高度，照遊戲的做法蓋，2027-01-02）：

| | 九份 9 塊 | 象山步道 9 塊 | 平地社區（中壢）9 塊 |
|---|---|---|---|
| 圖上的階梯 | 117 段 | 160 段 | 13 段 |
| 做成一階一階 | 103 | 123 | 0 |
| 維持步道 | 14 | 37 | 13 |
| 踏面 | 9,299 | 7,814 | 0 |
| 地高過踏面 5 公分以上 | 0 | 1 | 0 |
| 側牆底部懸空 | 0 | 0 | 0 |
| 踏面比底下最高的地高：中位數／95%／最多（公尺） | 0.03／0.57／1.95 | 0.03／0.37／1.02 | |
| 從頭走到尾（上、下各一趟） | 206 | 246 | |
| 走不過去（沒有階梯時） | 10（10） | 23（23） | |

- 走不過去的都是圖上的線穿過房子，有沒有階梯都一樣。
- 墊得最高的那幾處是路切出來、每公尺升 1.4 以上的邊坡，階梯從坡腳前面就開始往上。

`test/stairs.test.ts` 擋著：陡坡、緩坡、平地、上下坡、側坡、太陡、轉彎、接馬路、中間有路接進來、跨圖磚、房子、材質、地下的不畫。

## 內部

| 位置 | 內容 |
|---|---|
| `src/math/` | 向量、包圍盒、`MathUtils`、`SeededRandom`、`OMBB`。只留地圖程式用到的函式（`docs/math.md`） |
| `src/tile3d/features/` | 圖磚裡各種東西的型別、地面的疊放順序 `ZIndexMap` |
| `src/tile3d/builders/` | `Tile3DRing`、`Tile3DMultipolygon`、`utils`、`skeleton` |
| | `RoadBuilder`（一條路的面）、`SurfaceBuilder`（一塊面）、`FenceBuilder`、`GeometryGroundProjector`（把面切到地面格線上） |
| | `Tile3DProjectedGeometryBuilder`：路、面、破碎的邊、圍籬、矮牆，切好鋪在地上 |
| `src/tile3d/barrierGaps.ts` | 牆、圍籬、樹籬在路穿過的地方剪開 |
| `src/tile3d/stairs/` | 戶外階梯 |
| `src/tile3d/tilePart.ts` | 「一部分圖磚」：把幾個 handler 的高度問題併成一次問 |
| `src/tile3d/roadParts.ts` | 對外函式的本體：把下面的組起來，`Vec2` 這類物件不外傳 |
| `src/tile3d/handlers/` | `VectorPolylineHandler`（路、鐵軌、圍籬、牆）、`VectorNodeHandler`（點）、`PowerlineHandler`（電塔和電線）、`BankHandler`（溪邊的石頭和姑婆芋）。`VectorAreaHandler`（各種面和建物）見 `docs/d3.md` |
| `src/tile3d/groundMaterials.ts` | 地面的 45 個材質代號，`chooseGround` 決定一塊地用哪個（規則是 `classifyGround`） |
| `src/tile3d/taiwan/` | `RoadSurfaceHandler`：把一塊圖磚的路面組成一整片（轉角、路口、標線、分隔島、路緣） |
| | `StreetHandler`：路邊的東西。電線桿和電線、人行道和水泥地、紅線、水溝蓋、號誌、路燈、樹、盆栽、雜草、停著的機車 |
| | `townDensity`：這裡算不算市區 |
| | `Grid`、`geometry`、`polygons`（clipper-lib）、`region` |
| | 路面：`roadNetwork`、`networkRoads`、`roadShape`、`approach`（停止線在哪、哪條道往哪走）、`mappedCrossings`（斑馬線照圖還是照規則）、`junctionPaint`、`dividers`、`kerbs`、`redLines`、`edgePaint`（圖資的紅線、黃線對到哪條路緣）、`gutters`、`roadEdge`（水溝蓋、紅線、白線各在哪）、`sidewalks`、`forecourts`、`bayPad` |
| | 車道圖：`laneGraph`、`laneData`（傳送、跟隔壁對上）；停車場：`parkingLot` |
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
