# 看鄰居判定這是什麼（#43）

只看自己的 OSM 標籤常會畫錯：聚落裡標 `stream` 的其實是水泥水溝，山上標 `path` 的不是鋪路磚。`typeLines` 看一條線四周有什麼，再沿著線往兩頭看，決定它是什麼；同一條線可以分段。只輸出類型、把握和幾何要的數字，長相由遊戲決定。

## 用法
```js
// map：一塊圖磚（zoom 16），節點已換成 x 北、y 東的公尺（同 docs/geometry.md）
const own = getSurroundings(map);
const around = await Promise.all(getTilesToAsk(own, tileY).map(async ([dx, dy]) => ({
  dx, dy, surroundings: getSurroundings(await read(x + dx, y + dy, getNeighbourTileTypes()))   // getFeaturesOfTypes
})));
const polylines = typeLines(map, tileY, around, {own});
```
- 要在改動 `map`（切房子、鋪碼頭）**之前**呼叫，不然跟隔壁圖磚看到的不一樣。
- 有判定的線帶 `descriptor.judged`：`{rule, type, confidence, width?, waterDepth?, material?}`；`width`（圖上沒標寬度才換）和 `material` 也直接寫進 `descriptor`；畫線的程式（`VectorPolylineHandler`）在指定表和 `surface` 都沒說時照它鋪。沒有規則管的線是原來的物件；整塊都沒有就回傳原來的陣列，也不問鄰居。
- `rules` 可以只挑幾條，或傳自己的。

## 現有規則
| 規則 | 對象 | 判成 | 不動的 |
|---|---|---|---|
| `waterwayRule` | `waterway=stream` | `ditch`（寬 1.2、水深 0.2 公尺）／`stream` | `river`、`canal`、`ditch`、`drain`、寬過 4 公尺 |
| `pathRule` | `highway=path` | `paved`／`trail`（材質 `soil`） | 有 `surface` 的、`footway`、`pedestrian`、`steps` |

依據（分數相加，過門檻就是第一種）：
- `near`：離最近的房子、路多遠。`count`：附近有幾間，一間農舍不算聚落。`inside`：在樹林、公園、鋪面裡。
- `pipeUnder`：線在路邊斷掉，表示接涵管。**圖磚沒有地下的東西**，涵管只能這樣推；兩個斷頭相距 40 公尺內當成同一條繼續看。
- 每個地方的分數再跟線上前後 `window` 公尺的加權平均，過接頭、過涵管都算（鄰居的鄰居）。標了 `ditch`／`drain` 的照標籤，但會影響接著它的小溪。
- 山裡的路常沿著溪走、也常跨溪，所以只有路和涵管不會變水溝。

加規則：在 `src/neighbours.ts` 加一筆 `NeighbourRule`，放進 `neighbourRules`；換一種依據才要改 `src/neighbours/judge.ts`。

## 為什麼兩塊圖磚會一致
- 座標先換成圖磚的整數格（4096 格），只用差值算，搬到哪一塊算都是同一個數字。
- 每塊只拿自己方格內的線來判，切點在全台共用的格線（約 18 公尺）上。
- 一次判定最遠看 `getReach(rule)` 公尺，這範圍碰到的鄰居圖磚都會問到；沒碰到的不問。
- 鄰居讀不到時當成空地，那條邊可能不一致；重新載入就好。

## 用現成還是自己寫
找過（2026-12-31）：[osmenrich](https://github.com/sodascience/osmenrich)（MIT，R，離線統計一個點附近有幾個什麼）做法相近，但不能在瀏覽器逐磚算，也不管線的分段和接縫。其他找到的是標籤分類或推薦標籤的工具，沒有看空間關係的。自己寫，沒有抄程式碼，沒有加套件。`rbush` 不用：格子索引只要幾行，而且要照圖磚分開查才會一致。

## 實測（2026-12-31，`docs/n1/check.mjs`）
- 綠島：`way/494700756` 從山上下來是溪，末段 100 公尺在房子之間（離 2～29 公尺）是水溝；涵管 `1271736896` 過馬路後，`way/1271736895` 前 17 公尺是水溝，之後開闊地到海是溪。
- 烏來、武陵的山溪全部是溪；豐原市區的圳（`canal`）不動。
- 9 個地方 81 塊圖磚：接縫 27 處，沒有一處剛好在接縫換類型。每塊多：讀一塊鄰居 1.6 ms、判定 3.7 ms（最久 20 ms；雲端容器，真手機未測）。

## 還有哪些只看單一標籤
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
