# 看鄰居判定這是什麼（#43、#78、#87）

只看自己的 OSM 標籤常會畫錯：聚落裡標 `stream` 的其實是水泥水溝，山上標 `path` 的不是鋪路磚，堤上的 `service` 不是柏油路。一張規則表看四周有什麼，決定三種東西是什麼：
- **線**（`typeLines`）：沿著線往兩頭看，同一條線可以分段。
- **沒標示的整塊**（`typeGround`，`kind: 'block'`）：先切塊，再整塊投票，整塊同一種地面。
- **沒標示的地**（`typeGround`，`kind: 'ground'`）：在全台共用的格點上算分數，過門檻的圍成一塊。給切不出整塊的地方用。

只輸出類型、把握和幾何要的數字，長相由遊戲決定。

## 用法
```js
// map：一塊圖磚（zoom 16），節點已換成 x 北、y 東的公尺（同 docs/geometry.md）
const rules = adjustRules(getSurroundingRules(), {wharf: {threshold: 0.6}}).filter(rule => wanted.includes(rule.name));
const own = getSurroundings(map);
const around = await Promise.all(getTilesToAsk(own, tileY, rules).map(async ([dx, dy]) => ({
  dx, dy, surroundings: getSurroundings(await read(x + dx, y + dy, getNeighbourTileTypes()))   // getFeaturesOfTypes
})));
const polylines = typeLines(map, tileY, around, {own, rules, choices});
const ground = typeGround(map, tileY, around, {own, rules});
const areas = layQuays({map: {areas: map.areas.concat(ground), polylines}, scale});
```
- 要在改動 `map`（切房子、鋪碼頭）**之前**呼叫，不然跟隔壁圖磚看到的不一樣。
- 不傳 `rules` 時只用 `neighbourRules`（小溪、山徑），跟以前一樣；要其他規則就自己從 `getSurroundingRules()` 挑。
- 有判定的線帶 `descriptor.judged`：`{rule, type, confidence, width?, waterDepth?, material?, partOf?}`；`width`（圖上沒標寬度才換）和 `material` 也直接寫進 `descriptor`。沒有規則管的線是原來的物件；整塊都沒有就回傳原來的陣列。
- 地面回傳要加進去的面：`type: 'ground'`＋`material`（`createAreas` 畫在圖上所有東西下面），或 `partOf: 'quay'` 的港區陸地，交給 `layQuays` 跟碼頭鋪成一片。圖上已有東西的地方、水面不會蓋。
- `partOf: 'quay'` 的線不再是路：沒有車道、標線，路邊不長東西、不停車，鋪跟四周一樣的水泥；線還在 `map` 裡，車子照樣能走、別的東西照樣讓開。

**先後**：單一物件指定（`choices`）→ `surface` 標籤 → 規則 → 該類別的預設。

## 現有規則
| 規則 | 對象 | 判成 | 不動的 |
|---|---|---|---|
| `waterway` | `waterway=stream` | `ditch`（寬 1.2、水深 0.2 公尺）／`stream` | `river`、`canal`、`ditch`、`drain`、寬過 4 公尺 |
| `path` | `highway=path` | `paved`／`trail`（材質 `soil`） | 有 `surface` 的、`footway`、`pedestrian`、`steps` |
| `wharfRoad` | `highway=service`、`track` | 堤上、碼頭、港區、貼著防波堤的：`wharf`（併入碼頭水泥） | 有 `surface` 的、停車場裡的、其他路 |
| `harbour` | 整塊：碰到港池、或多半是港區的塊，到街道、步道、牆、圖上標示的面為止 | `wharf`（整塊併入碼頭水泥） | 寬過 400 公尺或大過 8 公頃的、四周多半是樹林、農田、沙灘的 |
| `harbourSide` | 同上，車道（`service`、`track`）也切 | 同上 | 同上 |
| `harbourRoad` | 同 `wharfRoad`，多看一項：在上面那種塊裡，或兩邊都是 | `wharf` | 同 `wharfRoad`；兩條擇一 |
| `apron` | 沿岸太長、切不出整塊的：港池到後面的路、房子、鋪面或另一邊的水，約 60 公尺內 | `wharf`（併入碼頭水泥） | 隔著路的、後面太遠的（只留 `layQuays` 的 10 公尺） |
| `wharf` | 港池和海（或防波堤）之間的窄地 | `wharf`（併入碼頭水泥） | 隔著街道或步道的；港池邊 10 公尺的水泥照舊由 `layQuays` 鋪 |
| `mole` | 同 `wharf`，堤再寬一點（約 57 公尺內），也算到堤上的牆為止；兩條擇一 | `wharf`（併入碼頭水泥） | 隔著街道或步道的 |
| `shore` | 路和水之間 20 公尺內 | `shore`（`gravel`） | 最近的水是港池的；圖磚分不出海和池塘、沙灘和懸崖：遊戲用 `isAllowed` 說哪裡可以 |
| `yard` | 擠在一起的房子之間 | `yard`（`concrete`） | 獨棟四周、公園、田 |
| `woodside` | 樹林外約 6 公尺 | `woodside`（`forest_floor`） | 房子和路旁邊 |

順序：`harbour` → `harbourSide` → `mole` → `apron`，前面判過的地後面不蓋。

依據（分數相加，過門檻就算）：
- `near`：離最近的房子、路多遠。`count`：附近有幾間，一間農舍不算聚落。`inside`：在樹林、公園、鋪面裡。
- `between`／`and`：一邊是甲、正對面是乙，看中間多寬。堤道就是港池和海之間的窄地。
- `block`（只有線）：在那條整塊規則判成的塊裡；切開塊的路看兩邊。那條規則要一起傳進來。
- `edge`（只有整塊）：塊的邊有多少是它（港池、樹林、房子……）。`inside: 'port'`：塊裡多少是港區。到 `full` 就算滿分。
- `pipeUnder`（只有線）：線在路邊斷掉，表示接涵管。**圖磚沒有地下的東西**，涵管只能這樣推；兩個斷頭相距 40 公尺內當成同一條繼續看。
- 線上每個地方的分數再跟前後 `window` 公尺的加權平均，過接頭、過涵管都算。標了 `ditch`／`drain` 的照標籤，但會影響接著它的小溪。
- 山裡的路常沿著溪走、也常跨溪，所以只有路和涵管不會變水溝。

鄰居的種類見 `NeighbourKind`；#78 加了 `street`（`service`、`track` 以外的車道）、`basin`（港池）、`port`（港區陸地）、`breakwater`。

## 整塊判定（#87）
![綠島南寮，左改前、右改後](shots/87/harbour.jpg)

1. **切塊**：每塊圖磚用自己有的東西塗成 256 × 256 格（約 2.2 公尺）：水、港池、牆、街道、步道、房子、防波堤、圖上標示的每一種面都是邊界；剩下連在一起的就是一塊。`surface` 有寫的港區當成已標示。
2. **投票**：數整塊的邊和裡面，分數過門檻就整塊都是。
3. **邊**：格子只用來找塊；畫的邊是把圖上真正的水岸、牆、路、面減掉，所以是直的、貼著圖。
- 一致：格子只看那塊圖磚自己的資料，誰來塗都一樣；塊要**整塊都看得到**才判（`maxSpan` 小於 500 公尺，3 × 3 塊圖磚裝得下），太大或伸進「跟這條規則無關」的圖磚（沒有 `needs`，也沒有碰到圖磚邊的 `hints`）就不判。兩邊的答案一定相同，不會在接縫切一刀。
- 沒判到的由 `ground` 規則接手。

**防波堤頂**：`layQuays({…, breakwater: 'quay'})` 沒寫 `surface` 的防波堤也鋪水泥，跟旁邊的碼頭連成一片；不傳照舊是石頭。

**交界**：地面規則加 `rough`（公尺），邊就照雜訊彎來彎去、碎開的寬度是它的一半（`descriptor.fringe`），給自然地面用；路、水、圖上的面擋住的地方照樣是直的。雜訊在每塊圖磚頭尾相接，接縫對得上。預設 0。

![烏石近海，左改前、右 `rough: 12`](shots/87/shore.jpg)

內陸：附近沒有港的圖磚不切塊，也不為它多問鄰居；空地本來就是同一片底層地面。要加內陸的整塊規則，寫一筆 `kind: 'block'` 就好。

## 加一條新規則
1. 在 `src/neighbours.ts` 加一筆 `NeighbourRule`（線）或 `GroundRule`（地面），放進 `allRules`。同一種東西有兩條規則時，前面的算數。**不要放進 `neighbourRules`**，那是沒指定規則時的預設，改了會動到別的遊戲。
2. 每個依據給 `name`，遊戲才改得到它的數字；門檻、距離、權重都寫在規則裡，程式裡不放數字。
3. 只跟少數東西有關的，寫 `needs`（附近沒有這些就不算）；那些東西可能剛好在隔壁圖磚時，再寫 `hints`（自己這塊有水才去問鄰居）。沒寫 `needs` 的線規則每塊都算。
4. 不成立時要維持原狀的線，`second` 寫 `isAsMapped: true`。
5. 整塊規則：`needs`、`hints`、`maxSpan`、`maxSize`、`isCutByLanes`（車道切不切）。地面規則：`beside` 是從什麼東西往外長、最遠多少，`stoppedBy` 是過不去的路，`squares` 是一邊幾格（越多越細也越慢）。
6. 測試照 `test/surroundings.test.ts`：成立、不成立、有 `surface`、隔一條街，和「問到的鄰居夠不夠、接縫對不對」。再用 `docs/n1/check.mjs` 看真圖磚。
7. 現有的依據不夠用才改 `src/neighbours/places.ts`。

**遊戲改數字**：`adjustRules(rules, {規則: {threshold, window, within, width, rough, maxSpan, maxSize, …, evidence: {依據: {weight, full, none, within}}}})`。依據沒有 `name` 的用它看的種類叫（`building`，`count` 的是 `buildingCount`）。名字打錯會丟錯誤，不會默默不管。

## 為什麼兩塊圖磚會一致
- 座標先換成圖磚的整數格（4096 格），只用差值算，搬到哪一塊算都是同一個數字。
- 每塊只拿自己方格內的線來判，切點在全台共用的格線（約 18 公尺）上；地面的格點也是全台共用，邊線只看兩個格點的分數。
- 只在圖磚外緣露出一點的路，照隔壁那塊的判定。
- 一次判定最遠看 `getReach(rule)` 公尺，這範圍碰到的鄰居圖磚都會問到；沒碰到的不問。
- 例外：港池在隔壁那塊、自己這塊連水都沒有時，不會去問，那一小段照一般的路畫。
- 鄰居讀不到時當成空地，那條邊可能不一致；重新載入就好。

## 用現成還是自己寫
#87 再找一次（2027-01-01，GitHub 搜尋）：[momepy](https://github.com/pysal/momepy)（BSD-3-Clause，Python）的 `enclosures` 也是拿街道、水岸當界線圍出塊，做法相同，但要整個城市一次算、靠 GEOS，不能在瀏覽器逐磚算，也不管接縫。所以自己寫，沒有抄程式碼、沒有加套件；多邊形加減照舊用 Clipper。

#78 再找過一次（2027-01-01，GitHub 搜尋）：沒有找到依周圍推斷鋪面、能在瀏覽器逐磚算的。[osm2streets](https://github.com/a-b-street/osm2streets)（Apache-2.0）是從標籤推車道和路口，不看周圍土地。圍出地面用的是 marching squares：[marchingsquares](https://www.npmjs.com/package/marchingsquares) 是 AGPL，不能用；[d3-contour](https://www.npmjs.com/package/d3-contour)（ISC）可以用，但只為這一步多帶兩個套件，圖磚邊還是要自己收，所以自己寫約 70 行，多邊形加減用庫裡已有的 Clipper。

找過（2026-12-31）：[osmenrich](https://github.com/sodascience/osmenrich)（MIT，R，離線統計一個點附近有幾個什麼）做法相近，但不能在瀏覽器逐磚算，也不管線的分段和接縫。其他找到的是標籤分類或推薦標籤的工具，沒有看空間關係的。自己寫，沒有抄程式碼，沒有加套件。`rbush` 不用：格子索引只要幾行，而且要照圖磚分開查才會一致。

## 實測（2026-12-31，`docs/n1/check.mjs`）
- 綠島：`way/494700756` 從山上下來是溪，末段 100 公尺在房子之間（離 2～29 公尺）是水溝；涵管 `1271736896` 過馬路後，`way/1271736895` 前 17 公尺是水溝，之後開闊地到海是溪。
- 烏來、武陵的山溪全部是溪；豐原市區的圳（`canal`）不動。
- 9 個地方 81 塊圖磚：接縫 27 處，沒有一處剛好在接縫換類型。每塊多：讀一塊鄰居 1.6 ms、判定 3.7 ms（最久 20 ms；雲端容器，真手機未測）。

## 碼頭和海邊的實測（#78，2027-01-01）
![綠島南寮的堤道，左改前、右改後](shots/78/mole.jpg)

- 綠島：`way/407487523` 沿堤 480 公尺全部併入碼頭水泥；上岸後接到街上的 41 公尺離港池 45 公尺以上，照舊是路。堤道從港池到防浪牆是一整片，防波堤的石面照舊。
- 楊梅、台北、中壢等市區的真圖磚：`service` 一條都沒變。
- 13 個地方 117 塊圖磚：不傳 `rules` 的結果和改之前完全相同；索引改成用到哪種才整理，判定少花約三成時間。
- 加上 `wharfRoad`、`wharf` 後每塊多花（雲端容器，真手機未測）：市區 0～3 ms，港口平均 8～13 ms、最久約 50 ms。要問的鄰居：沒有水的圖磚不變，有水的平均多 1～6 塊（多半是岸邊本來就要讀的）。

## 整塊判定的實測（#87，2027-01-01，雲端容器，真手機未測）
每處 3 × 3 塊，改前是 #78 那套（`wharfRoad`、`wharf`、`shore`），改後是 `harbourRoad`、`harbour`、`harbourSide`、`mole`、`apron`、`shore`（`rough: 12`）。只算判定，蓋一整塊圖磚要一秒上下。

| 地方 | 每塊判定 ms（最久） | 每塊問幾塊鄰居 |
|---|---|---|
| 綠島 | 19.2 → 36.1（最久 43 → 80） | 6.7 → 7.0 |
| 烏石 | 28.0 → 52.8（最久 50 → 109） | 6.8 → 7.3 |
| 南方澳 | 35.7 → 72.1（最久 53 → 111） | 7.0 → 7.8 |
| 基隆 | 32.9 → 73.8（最久 62 → 141） | 6.8 → 7.4 |
| 高雄港 | 35.0 → 81.3（最久 52 → 124） | 7.7 → 8.0 |
| 安平 | 40.1 → 88.9（最久 74 → 147） | 6.0 → 7.2 |
| 烏來 | 1.8 → 1.8（最久 4 → 3） | 3.7 → 3.7 |
| 豐原 | 4.4 → 4.4（最久 17 → 17） | 2.2 → 2.2 |
| 中壢 | 19.0 → 20.8（最久 34 → 37） | 4.6 → 4.6 |
| 台北101 | 19.9 → 20.3（最久 53 → 56） | 3.8 → 3.9 |
| 嘉義鄉下 | 5.9 → 7.7（最久 22 → 27） | 2.1 → 2.3 |
| 楊梅 | 19.9 → 23.1（最久 40 → 42） | 4.3 → 4.6 |
| 斗六 | 1.2 → 1.3（最久 6 → 7） | 1.0 → 1.0 |

- 內陸七處（63 塊）把 `rough` 設 0 比，輸出完全相同：沒有一塊地變成碼頭，路也都沒變。
- 接縫：16 張亂數地圖、每張兩條接縫，兩邊判的地差不到千分之五；只問需要的鄰居和八塊全問，答案完全相同。
## 還有哪些只看單一標籤
- 路緣圍起來的小空地：**圖磚沒有 `barrier=kerb`**，看不出來，沒有做。要做得先把路緣切進圖磚。
- 路邊水溝蓋：有房子的路兩側都鋪，不管圖上旁邊是不是已經有一條水溝。
- `highway=footway` 沒標 `surface` 一律路磚，山上也是；台灣很多公園步道也這樣標，要先看圖再收進 `pathRule`。
- `highway=track` 一律土路，聚落裡和田間的產業道路其實多是水泥。
- 溪岸：30 公尺內有房子就畫水泥岸，跟這條水是溪是河無關。
- `surface=unpaved`、`gravel`、`compacted` 都當土路。

## 接上 Tin 前後（`docs/n1/compare.mjs`，tin-apocalypse `28f85104` 前後，雲端容器）
| | 水岸三角形 | 山徑 | 建一塊（4 次平均） |
|---|---|---|---|
| 綠島 | 11506 → 8740 | 8 個改成土 | 1010 → 940 ms |
| 九份 | 不變 | 368 個改成土 | 1116 → 1299 ms |
| 烏來 | 不變 | 493 個改成土 | 228 → 302 ms |
| 豐原 | 18258 → 17704 | 無 | 3660 → 3520 ms |
| 台北 101 | 整塊相同 | 無 | 1946 → 2165 ms |

- 台北 101 沒有要判的東西、輸出相同，時間也差一成：這些差別多半是量測雜訊。六個地方合計 39.8 → 40.7 秒。
- 走到一個地方下載的圖磚（5 × 5 塊）：綠島、中壢不變；九份 380 → 407 KB、烏來 618 → 632 KB、豐原 1019 → 1169 KB。多的是最外圈再外面那幾塊，走過去時本來也會載。

測試圖磚在 `test/fixtures/neighbours/`，由 `docs/n1/fixtures.mjs` 從真圖磚抽出。© OpenStreetMap contributors（ODbL）。
