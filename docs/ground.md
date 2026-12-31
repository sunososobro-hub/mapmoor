# 整地（D2，#6）

`src/earthworks/` 是從 Tin `a126801a` 的 `src/lib/earthworks`（和 `tile3d/builders/earthworksCutter.ts`）原樣搬來的，只改了引入路徑。Tin 還沒接上。

## 公開的函式（型別在 `src/earthworks.d.ts`）

| 函式 | Tin 原本的名字 |
|---|---|
| `createEarthworks({strips, getNatural, getBump, coast, getDetail})` | `new Earthworks(...)`，順序相同 |
| `createEarthworksMap()`、`getFirstCell` | `EarthworksMap` |
| `createCoast(source)` | `Coast.create` |
| `createBumps`、`getRoadStrips` | 同名 |
| `loadLandHeights(getHeights)`、`loadFineLand(getHeights)` | `LandHeights.load`、`FineLand.load` |
| `getGroundGrid()`、`getCornerWeights` | `grid.ts` 的常數，加上 `Reach`、`IndexSide`、`WallUnit`、`QuayTop`、`BedDepth`、`CoastShare` |

- `getLie` 回傳位元，數字跟 Tin 的 `Lie` 相同。
- `earthworksCutter` 還沒公開：它靠「正在蓋的那一塊」這個模組層變數，要跟岸邊的程式一起搬完才有用。

## 比對
`NODE_USE_ENV_PROXY=1 node docs/d2/compare.mjs ../tin-apocalypse`：用 Tin 的程式蓋整塊圖磚，一次用它自己的整地，一次換成 `dist/mapmoor.js`（替換檔在 `docs/d2/shim/`），真的地圖和高度，逐位元比對全部輸出和地面高度。屋頂骨架只能在瀏覽器跑，兩邊都略過。

2026-12-31，Tin `a126801a`、build `6009b1da8f8a8636`：台北101、綠島南寮漁港、中壢、高雄港、基隆港、阿里山、淡水河口、自製島碼頭共 8 塊，全部相同。
建一塊的時間（8 塊各 5 次合計，不含下載，雲端容器、非手機）：舊 34.2 秒、新 34.4 秒，在誤差內。
