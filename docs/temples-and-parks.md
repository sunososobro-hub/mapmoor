# 廟和公園（#173）

地圖上把「這裡是宗教場所」「這裡是公園」另外標，不寫在建物上。這裡把它變成：哪一棟是廟，公園裡鋪什麼、種什麼。規則全台同一套，不寫地點；數字都是參數。**不叫這些函式，輸出跟以前逐位元相同。**

要圖磚有 `worship`、`park` 兩層（#155），讀取時開 `extras: ['worship', 'parks']`（[`vector.md`](vector.md)）。舊圖磚沒有這兩層時：`markTemples` 回傳原本的清單，`createParks` 回 `null`。型別和單位在 `src/places.d.ts`。

## 接法

```js
const reader = map.createVectorTileReader(fetchTile, {extras: ['worship', 'parks']});
// worship、parks 的節點要跟其他東西一起換成 x 北、y 東的公尺（docs/geometry.md）

// 1. 廟：在切房子、排店面（planTown）之前
const around = await Promise.all(map.getTempleTilesToAsk({map: tile, y}).map(async ([dx, dy]) => (
  {dx, dy, map: await readMoved(x + dx, y + dy, map.getTempleTileTypes())}            // getFeaturesOfTypes，節點也要換
)));
tile.areas = map.markTemples({map: tile, y, around});

// 2. 公園：planTown 之後，房子和路都定了
const parks = map.createParks({map: tile, x, y, scale});                               // 沒有公園是 null
createAreas({drawnAreas: drawnAreas.concat(parks?.ground ?? []), …});                  // 只加進要畫的，不要放進 map.areas
createStreet({…, parks});                                                              // 路邊的東西和水泥不進公園
parts.push(parks.things);                                                              // 樹和長椅，用法同其他「一部分圖磚」
```

改數字：`rules: {reach: 4}`、`rules: {treeArea: 300, room: {path: 2}}`，沒寫的用預設。預設值問 `getTempleRules()`、`getParkRules()`。

## 廟

`markTemples` 只把 `buildingKind` 改成 `temple`，之後跟圖上標 `building=temple` 的走同一條路：不開店面、不掛招牌、不切連棟、不換零件屋；圖上有標高度、屋頂、外牆的照圖，不硬套廟的外觀。

| 圖上有的 | 哪一棟是廟 |
|---|---|
| 一個點，落在建物裡 | 那一棟；兩棟疊在一起取小的，其中一棟是別的用途（店、教堂……）就都不算 |
| 一個點，在建物外 | 最近的那棟，牆離點 6 公尺（`reach`）內。第二近的只差不到 2 公尺（`lead`）、或那棟大過 400 平方公尺（`mostBeside`）就不配 |
| 範圍，畫在建物本身 | 那一棟 |
| 範圍，裡面有好幾棟 | 只有最大的那棟，其他照舊。裡面已經有標 `temple` 的就都不動。建物要有一半以上在範圍裡 |

- **宗教**：只認 `taoist`、`buddhist`、`chinese_folk`（`religions`）。同時標了別的宗教就不算。教堂、清真寺、孔廟（`confucian`）、神社都不會變。
- **沒標宗教**：看那個地方的名字，沒有就看建物的名字，有「廟、宮、寺、殿、祠、壇」才算。但「清真、教會、教堂、聖殿、天主、基督、耶穌、福音、禮拜、聚會所、神社」等（`otherFaiths`）一律不算：清真寺有「寺」，聖殿有「殿」。
- **只動說得不清楚的建物**（`kinds`）：`yes`、沒寫、`house`、`residential` 這類，和 `religious`、`shrine`、`public`。公寓、店、學校、工廠、教堂、車棚都不動。大過 2,000 平方公尺（`mostArea`）、標了超過 5 層（`mostLevels`）也不算。
- **圖磚還沒有廟那個點的名字**，只有 `religion`。程式會讀 `name`，圖磚有帶就用；現在只能靠建物自己的名字。

**跨圖磚**：一棟建物在它附近約 50 公尺內的圖磚都整棟有，宗教場所的點只多帶約 9 公尺，範圍會被切開。所以點由它所在的那塊圖磚判，範圍裡的建物由建物中心所在的那塊報，大家再一起比大小；給了 `around`，兩邊的答案就一樣。沒給的話，邊上的建物可能一邊是廟、一邊不是。範圍跨過三塊以上圖磚時不保證。

## 公園

| 東西 | 怎麼做 |
|---|---|
| 地面 | 圖上沒畫東西的地方鋪 `grass`，步道兩側 0.6 公尺（`pathsideWidth`）是踩禿的 `soil`，邊碎開。都是現有的地面代號 |
| 誰在上面 | 草地壓在圖上所有東西下面：球場、遊樂場、步道、草坪、花園照圖。水、樹林、灌木、田底下不鋪 |
| 樹 | 每 180 平方公尺（`treeArea`）一棵，6～10 公尺高。圖上有畫樹（`leastMapped`：1 棵）或樹林佔一成以上（`leastWoods`）的公園不種 |
| 樹讓開 | 步道 1.5、路 2、球場和遊樂場 3、水 2、房子 3、圖上的東西和牆 1.5、公園邊 1.5 公尺（`room`） |
| 長椅 | 每 55 公尺見方（`benchSpacing`）最多一張，靠步道、面向步道。圖上有長椅或野餐桌的公園不放 |
| 路邊的東西 | `createStreet({parks})`：機車和格線、路樹、盆栽、雜草、路燈、變電箱、垃圾不進公園；屋前水泥不鋪進去，貼著公園的路肩也不鋪。人行道、電線桿和電線、號誌照舊 |

- 樹和長椅照圖磚裡的方格放，每塊圖磚只管自己的格子：同一塊每次都一樣，接縫兩邊不會重複、也不會緊貼。
- 「圖上有沒有畫樹」每塊圖磚只看自己那一塊公園。大公園只畫了一半的樹時，沒畫的那塊圖磚會種。
- 遊戲自己在公園裡擺的東西，要自己避開 `things`。

![俯視圖，左沒開、右打開](shots/173/parks.jpg)

<sub>用真的函式算出來的位置，平面示意，不是遊戲畫面。圖：`node docs/places/draw.mjs <樣本資料夾> 輸出.jpg`。</sub>

## 掃描

`docs/places/sample.mjs` 做樣本：線上的真圖磚，加上用 OpenStreetMap 官方資料照製圖規則切的 `worship`、`park` 兩層；每個地方只問一次。`docs/places/scan.mjs <資料夾> --list` 逐一列出。2027-01-02，29 塊（東港、台南、九份、艋舺、蘆洲、大安）：

- **新認出 18 間廟**，逐一對過名字，都是廟；14 間靠 `religion`，4 間靠建物的名字。教堂、天主堂、清真寺都沒變。
- 兩塊以上圖磚都有的建物 1,365 棟，兩邊答案全部相同。
- 名字像廟、圖上沒標宗教、建物也沒名字的點沒認出來（北天宮、代府殿、慈明宮等），要等圖磚帶名字。
- **公園 70 塊**（跨圖磚的各算一塊）：草地 23.2 萬平方公尺、土 4.6 萬平方公尺（含步道底下看不到的）、樹 523 棵、長椅 65 張。
- 時間（雲端容器，Node，真手機未測）：廟每塊約 8 毫秒，平均問 6 塊鄰居（讀鄰居另計，一塊約 1.6 毫秒）；有公園的圖磚每塊約 22 毫秒。都可以在 Worker 做。

測試：`test/temples.test.ts`、`test/parks.test.ts`；真圖磚 `test/fixtures/places/54881_28048.pbf`（蘆洲，© OpenStreetMap contributors，ODbL）。
