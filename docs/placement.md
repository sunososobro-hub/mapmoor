# 哪裡能放什麼（#82）

草、坡面植物、石塊、雜草叢都查同一份：`src/placement.ts`（面的分類和規則表）、`src/ditches.ts`（水溝範圍）。只管「能不能放」，長多密、多大、怎麼畫留在遊戲。

- 面：`Surfaces` 的 `open`、`road`、`built`、`taken`（只增不改）；`getSurface(material, use)` 由地上貼圖的材質和用途判斷，回傳 `null` 表示看它下面那層。
- 規則：`getPlacementRules()`／`mayStand(kind, surface)`。`ditch` 是離水溝要再多留的公尺。

| 種類 | 可以放的面 | 水溝退縮 |
|---|---|---|
| `grass` | `open`、`taken`（哪種貼圖長多少由遊戲定） | 葉片半徑（遊戲傳）；開口外另有 0.15 的溝緣 |
| `bankPlant` | `open`、`road`（只往內靠邊，多遠由遊戲定） | 0.6 |
| `bankStone` | `open` | 0.6 |
| `weedClump` | 圖上原本的位置 | 水面邊起 0.3，再加叢的半徑 |

- `createDitchClear(trenches, pieces, scale, isStrip)`：挖溝的開口加上不挖的平面溝條；`isNear`、`forEachNear` 查。
- `keepWeedsOffDitches(instances, ditches, scale, rim)`：拿掉會垂進水溝的雜草叢。

樹林裡哪裡長樹是另一份網格（`forestRoom`，#68）。生成點和地面痕跡目前沒有依面類型的規則。

## 樹林裡哪裡長得下樹（#68）
`src/tile3d/forestRoom.ts`：一塊圖磚一張圖，每格是「離最近的空地（路、河、房子、樹林邊）幾公尺」。哪個數字長什麼、怎麼畫留在遊戲。

| 函式 | 做什麼 |
|---|---|
| `getForestRoom({map, scale, laid})` | `map` 是節點已轉到圖磚座標（x 往北、y 往東）的圖磚，`scale` 是一公尺幾個單位，`laid` 是鋪在地上的面（人行道、屋前水泥地讓樹退開）。沒有樹林回 `null` |
| `readForestRoom(room, north, east)` | 讀某一點的公尺數；`north`、`east` 是 0～1 |
| `getForestRoomGrid()` | 格式：`size` 256（四邊各多 `padding` 1 格）、`reach` 16、`lowest` -4 |

- 網格是 `size × size` 個 byte，先列（往北）後行（往東）；0 代表 `lowest`、255 代表 `reach` 公尺，負的是空地本身。遊戲的著色器直接讀這個格式，只能新增不能改。
- 遊戲在地圖程式載到前就要用 `size`、`reach`、`lowest` 的話，自己寫一份，用測試比對 `getForestRoomGrid()`。
