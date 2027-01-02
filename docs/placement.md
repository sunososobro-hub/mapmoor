# 哪裡能放什麼（#82、#102）

草、坡面植物、石塊、雜草叢、樹林地被都查同一份。只管「能不能放」，長多密、多大、怎麼畫留在遊戲。要問兩件事：

1. **下面是什麼面**：`src/placement.ts` 的 `getSurface`、`mayStand(kind, surface)`。
2. **旁邊有沒有占位的東西**：`src/occupied.ts` 的 `createOccupied(...).mayStand(kind, x, z, radius)`。`radius` 是它伸到多遠（葉片、風吹都算），一定要傳。

## 占位：溝蓋、人孔上不長東西（#102）

```js
const occupied = createOccupied({
  scale,                         // 一公尺幾個圖磚單位
  pieces,                        // 鋪在地上的三角形：{position, offset?}
  getOccupant: (piece, vertex) => getOccupant(materialOf(piece, vertex)),   // 一般地面回 null
  trenches,                      // 挖開的溝口（選填）
  sources: [{occupant: 'floor', isNear: (x, z, reach) => ...}]              // 只有遊戲知道的東西（選填）
});
occupied.mayStand('grass', x, z, radius);   // 圖磚座標和圖磚單位
```

規則表 `OccupantRules`（`getOccupantRules()`）。數字是葉尖和腳印之間要留的公尺；「可」在程式裡是 `null`，表示想過了、故意放行：

| 占位 | 直立植物（`grass`、`bankPlant`、`weedClump`、`woodPlant`） | 石塊 `bankStone` | 雜物 `litter`、地面痕跡 `mark`（落葉、污漬、裂縫雜草）、生成點 `spawn` |
|---|---|---|---|
| `ditch` 水溝 | 0／0.6／0.3／0 | 0.6 | 可 |
| `drainGrate` 溝蓋（格柵和水泥蓋板）、`manhole` 人孔 | 0 | 0 | 可 |
| `floor` 屋內、店面地板 | 0 | 0 | 可 |
| `paint` 標線 | 可（下面的路面自己會擋；路緣的草可以垂到線上） | 可 | 可 |
| `kerb` 路緣、`wall` 牆腳 | 可（雜草本來就長在這） | 可 | 可 |

- **新增一種固定物**：`Occupant` 加名字、`OccupantRules` 加一列；是地面材質的話在 `OccupantMaterials` 加一行，不是的話交一個 `{occupant, isNear}`。撒東西的程式不用改。
- 表裡沒有的占位會直接報錯，不會默默放行。整列都是「可」的不建索引。
- 固定物的貼圖在面的分類用 `use: 'fixture'`：看它下面那層。當成別的面，路上會多出一個假的「路緣」，坡面植物就圍著人孔長。
- `createDitchClear` 是 `ditch` 的占位來源；還是線的水溝用 `createDitchLines`。`clearWeedClumps(instances, mayStand)` 拿掉伸過去的雜草叢（`keepWeedsOffDitches` 是只認水溝的舊入口，照舊能用）。

## 面

- 面：`Surfaces` 的 `open`、`road`、`built`、`taken`（只增不改）；`getSurface(material, use)` 由地上貼圖的材質和用途判斷，回傳 `null`（標線、固定物）表示看它下面那層。
- 規則：`getPlacementRules()`／`mayStand(kind, surface)`。`ditch` 是離水溝要再多留的公尺。

| 種類 | 可以放的面 | 水溝退縮 |
|---|---|---|
| `grass` | `open`、`taken`（哪種貼圖長多少由遊戲定） | 葉片半徑（遊戲傳）；開口外另有 0.15 的溝緣 |
| `bankPlant` | `open`、`road`（只往內靠邊，多遠由遊戲定） | 0.6 |
| `bankStone` | `open` | 0.6 |
| `weedClump` | 圖上原本的位置 | 水面邊起 0.3，再加叢的半徑 |

- `createDitchClear(trenches, pieces, scale, isStrip)`：挖溝的開口加上不挖的平面溝條；`isNear`、`forEachNear` 查。
- `keepWeedsOffDitches(instances, ditches, scale, rim)`：拿掉會垂進水溝的雜草叢。

樹林裡哪裡長樹是另一份網格（`forestRoom`，#68），地被再問一次占位。雜物、生成點和地面痕跡目前沒有依面類型的規則。

## 樹林裡哪裡長得下樹（#68）
`src/tile3d/forestRoom.ts`：一塊圖磚一張圖，每格是「離最近的空地（路、河、房子、樹林邊）幾公尺」。哪個數字長什麼、怎麼畫留在遊戲。

| 函式 | 做什麼 |
|---|---|
| `getForestRoom({map, scale, laid})` | `map` 是節點已轉到圖磚座標（x 往北、y 往東）的圖磚，`scale` 是一公尺幾個單位，`laid` 是鋪在地上的面（人行道、屋前水泥地讓樹退開）。沒有樹林回 `null` |
| `readForestRoom(room, north, east)` | 讀某一點的公尺數；`north`、`east` 是 0～1 |
| `getForestRoomGrid()` | 格式：`size` 256（四邊各多 `padding` 1 格）、`reach` 16、`lowest` -4 |

- 網格是 `size × size` 個 byte，先列（往北）後行（往東）；0 代表 `lowest`、255 代表 `reach` 公尺，負的是空地本身。遊戲的著色器直接讀這個格式，只能新增不能改。
- 遊戲在地圖程式載到前就要用 `size`、`reach`、`lowest` 的話，自己寫一份，用測試比對 `getForestRoomGrid()`。
