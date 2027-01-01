# 林型（#141）

哪裡是闊葉林、針葉林、竹林。圖磚放在獨立的 `woodType` 層，跟「哪裡有樹林」（`forest`、`woodFill`）分開，所以不改任何一塊樹林的形狀。

- **資料**：農業部「第四次森林資源調查全島森林林型分布圖」，https://data.gov.tw/dataset/57873 。航照立體像片判釋，TWD97（EPSG:3826），583,332 塊。一份 453 MB 的 zip，抓的是 2025-02-16 上架那份。
- **只有本島和近島**，沒有澎湖、金門、馬祖。那裡和沒有資料的地方，遊戲照原本的規則種。
- **一定要標的文字**（政府資料開放授權條款第 1 版）：`農業部／第四次森林資源調查全島森林林型分布圖。此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。政府資料開放授權條款：https://data.gov.tw/license`

## 有哪些型

| 型（`ForestTypes`） | 從哪來 |
|---|---|
| `broadleaved` 闊葉 | 闊葉樹林型 |
| `conifer`、`plantedConifer` 針葉（天然、人工） | 針葉樹林型，照「天然／人工」欄分開 |
| `mixed`、`plantedMixed` 針闊混 | 針闊葉樹混淆 |
| `bamboo` 竹林、`mixedBamboo` 竹木混 | 竹林；竹闊、竹針、竹針闊混淆 |
| `mangrove` 紅樹林 | 調查沒有分，用 OpenStreetMap 的 `wetland=mangrove` |
| `windbreak` 海岸防風林 | 人工闊葉林，離海岸線 1 公里內 |

待成林地、裸露地、陰影不算數，照旁邊的。**調查沒有樹種**，松、檜木、鐵杉、冷杉是照海拔推的，見下。

## 切圖規則（`tools/map/foresttypes.py`）

1. **OpenStreetMap 寫了的優先**（`leaf_type`、`genus`、`species`……）。但圖上只寫「闊葉」而調查說是竹林，或只寫「針葉」而調查說是人工林，兩邊沒有矛盾，用調查的。
2. 往外延 60 公尺：調查的林緣跟圖上的樹林對不齊，不延的話林緣會變成「不知道」。沒有樹林的地方不會因此長樹。
3. 小於 0.2 公頃的碎塊併進旁邊；邊界先模糊再描，不是方格。
4. 規則測試：`python3 tools/map/foresttypes_test.py`，`npm test` 也會跑。切圖紀錄會印每一型的面積和 25 個地方的抽樣。

## 遊戲怎麼用

```js
const reader = createVectorTileReader(fetchTile, {forestTypes: true});
const {forestTypes} = await reader.getCollection(tile);          // 64 × 64 格，一格約 9 公尺；舊圖磚沒有這個欄位
const type = readForestType(forestTypes, north, east);            // 0～1，從圖磚西南角算；0 = 不知道
const stands = getForestStands(type, height);                     // {pine: 0.7, cypress: 0.3}，加起來是 1；不知道回 null
```

- **不給選項就跟沒有這一層一樣。** 舊遊戲也會略過。林型不會混進 `areas`，不然會被當成空地。
- 哪種樹用哪個模型由遊戲決定。partmoor `forest` 的 `mix` 吃得下這個比例，界線彎曲也在那邊做。

## 多高種什麼（`getForestStandDefaults`，可以用第三個參數改）

| 型 | 由低到高（公尺） |
|---|---|
| 天然針葉 | 松 → 1,800 檜木 → 2,500 鐵杉 → 3,050 冷杉 |
| 人工針葉 | 松 → 400 柳杉 → 1,900 檜木 → 2,600 鐵杉 → 3,100 冷杉 |
| 防風林 | 40 公尺以下木麻黃，以上照闊葉 |

- 每條界線上下各 125 公尺慢慢換。針闊混各一半，竹木混是竹子六成。
- 界線照台灣的山地植群帶（霧林帶 1,800～2,500 公尺、鐵杉雲杉帶到約 3,100 公尺、冷杉帶以上）取整，不是調查的數字。同一個高度的乾坡和濕坡，這裡分不出來。

## 會種錯的地方

- 調查用的是十多年前的航照，之後砍掉、燒掉、改種的不知道。
- 針葉林只有兩類，台灣杉、雲杉、杉木都併進最接近的那一帶。
