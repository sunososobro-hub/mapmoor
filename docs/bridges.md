# 橋（#67）

從 Tin `cda3751b` 搬來：車走的橋（tin-apocalypse#686）和步道橋、吊橋（tin-apocalypse#1160）。型別和單位在 `src/bridges.d.ts`，只增不改。

橋會跨好幾塊圖磚，所以分兩步：
1. **每塊圖磚**（Worker）：`getRoadBridges`、`getFootbridges` 從圖磚的 `bridges` 挑哪些路上橋，回傳 `pieces`（一串數字）和「哪些線、哪些面不要再畫在地上」。
2. **有周圍圖磚的那一邊**（頁面）：`buildBridgeDecks` 把各塊的 `pieces` 接起來算高度，`createDeckIndex` 回答某一點上面有哪幾層橋面。

| 函式 | 做什麼 |
|---|---|
| `getRoadBridges({map, size, scale, rules, materialNumbers, markMotorways})` | 車道橋（`markMotorways` 選填：橋面的 U 標出國道，見 `docs/geometry.md`）：`pieces`、`isRaised`、`isOutline`、`toGround`（地面只留兩端接路口的一小段）、`isBelow` |
| `getFootbridges({map, size, scale, rules})` | 步道橋。樓梯、貼著車道橋走的步道不算 |
| `isInWater(at, areas)` | 這一點是不是水面 |
| `buildBridgeDecks({tiles, getGround, rules, scale, isLoaded, foot})`、`…InSteps` | 所有橋面的分段。給 `foot` 就算步道橋。`InSteps` 每做約一毫秒讓一次 |
| `getBridgePlacesBeyond(tile, scale)` | 橋伸到哪幾塊還要等的圖磚 |
| `createDeckIndex({segments, scale})` | `getHeights`（人站多高）、`getAlong`（照路的方向，不會拿到上下交叉的那座）、`getNearest`、`isCovered` |
| `getDeckEdge`、`getDeckWalk`、`getParapetSpans`、`getRailSpan` | 橋面邊線、人行道寬、哪一段有護欄 |
| `getHungDecks(segments, low)` | 圖上寫 `suspension` 的橋，各接回一條線，給遊戲掛橋塔和鋼纜 |
| `getLanePaint({lanesForward, lanesBackward, walkLeft, walkRight, material})` | 遊戲自己帶的橋面上畫幾條車道 |
| `getBridgeMarks()` | 分段 `flags` 各位元的意思、人行道比車道高多少 |

- 橋面怎麼畫、用什麼模型、橋墩多密、淨高多少，由遊戲決定；數值從 `rules` 傳進來。
- **`size` 由遊戲傳**：同一座橋的兩塊圖磚要用同一個值問，不然接不起來。
- `getRoadBridges`、`getFootbridges` 要在其他東西改動 `map` 之前問。
- 涵洞（全長不到 `minLength`）留在地上；跨出圖磚的一律當長橋，兩邊才會答一樣。
- 高度還不知道的橋先不出現，等 `getGround` 有答案再問一次。
- `rules.motorways` 選填：國道的橋面整條算平順，見 [`motorways.md`](motorways.md)。不給就跟以前逐位元相同。

## 遊戲自己帶的橋（tin-apocalypse#1356）
地標有自己的模型時，地圖那座要讓位，但車和人還是要有橋面。
- `rules.own`：這幾條 OSM 路（含人行道）的橋面由遊戲帶。照樣算在橋上（`isRaised`、`isOutline`、`isBelow`），地面只留接路口的一小段，不出 `pieces`；圖上沒標成橋的引道也一樣讓。車道橋和步道橋的規則都要給。
- `rules.apart`：這幾條步道橋旁邊雖然有車道橋，也不當它的人行道，自己從一頭走到另一頭（例如從遊戲的橋面旁邊、沿著匝道下來的自行車道）。兩種規則都要給。
- `buildBridgeDecks({…, own})`：遊戲的橋面分段（跟回傳的同一種）。會跟其他橋面一起回傳，貼著走的人行道照它的高度；步道橋的一端在它旁邊（橋邊 4 公尺內、高出地面 1 公尺以上）就接到橋邊，從那個高度直直下來；車道橋的一端接在它上面時，也從那個高度接著走，到另一端落地，中途不再多拱一次，只在低於一般橋高的地方抬起來；那一端有地面的路接上來的不算，照舊落地（tin-apocalypse#1434）。
- 分段寫 `square: true`：兩端是直的，陡的引道轉折處不會踩出一階（預設的圓端會多伸出半個橋寬）。
- 都不給，結果跟以前逐位元相同。

## 內部
`src/tile3d/bridges/`：`decks.ts`（高度、分段、查詢）、`roadBridges.ts`、`footbridges.ts`（挑哪些）、`hungDecks.ts`（吊橋）、`smoothDecks.ts`（國道平順，#169）。跟 Tin 原版只差：材質改用代號對照表，註解和引用的寫法。

## 比對
兩支都要先在兩份 Tin 裡 `npm ci`。2027-01-01，線上圖磚，Tin `cda3751b` 對接線後：
- `node docs/d1/tiles.mjs <接線前> --wired=<接線後> --online=…`：整塊圖磚，平地和坡地，含碧潭（54892/28073、54893/28073）、淡水河的車道橋（54885/28055、54886/28056）、台北 101、南方澳、54893/28067、54899/28052；加上七塊存檔的圖磚。逐位元相同。
- `node docs/bridges/compare.mjs <接線前> <接線後>`：八個地方各 3×3 塊，頁面那一邊的全部輸出：橋面、欄杆、橋墩、碧潭吊橋的塔和鋼纜的網格，擋人的牆，走上去的高度，沿每座橋走一遍。逐位元相同。地形和水面是假的，橋塔模型是真的。
  - 選地點要含「車道橋自己帶人行道」的（54893/28067 等三處）：只看前五處時，把路緣高度改掉比對也不會紅。加了之後，查高度的路緣多千萬分之一倍、畫面的路緣多 1 公釐都抓得到。
