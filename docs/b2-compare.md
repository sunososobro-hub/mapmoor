# B2：材質分類跟 Tin 現況的比對（2026-12-31）

- 基準：tin-apocalypse `dev` `e03f7f25`；地圖 `t/fe6a2a0d53768978872c3f34f1fe776058506378.pmtiles`（富士用 `t/9c16f6abc50c6920de7dc56fc3b01938f4726bd7.pmtiles`）。
- 範圍：tin-apocalypse#1040 的 7 個機位，每個取目標點周圍 3×3 張 z16 圖磚，共 63 張。
- 做法（[`b2/compare.test.ts`](b2/compare.test.ts)）：圖磚走遊戲原本的流程，攔下每一片路和地面實際畫出的貼圖，再跟 `classifyGround` 的材質和依據比。跑兩輪：不指定任何物件，和每三個物件指定一個。

| 機位 | 片數 | 不同 |
|---|---|---|
| ludao | 105 | 0 |
| nanfangao | 293 | 0 |
| taipei101 | 4,167 | 0 |
| douliu | 1,111 | 0 |
| farm | 256 | 0 |
| mountain | 757 | 0 |
| fuji | 616 | 0 |

兩輪都是 0 片不同。

## 分類時間
同一批 7,305 片，用打包後的程式（Node，三次中位數）：每張圖磚現在的 `groundMaterials.ts` 約 24–25 µs，`classifyGround` 約 15–16 µs。
在 jest（ts-jest 轉譯、沒壓縮）裡量是 38 µs 對 42–45 µs；遊戲出貨的是打包版。

## 跟 Tin 不完全一樣的地方
- 水面和鐵軌即使被指定，`basis` 仍回 `default`（本來就不套用）；Tin 的 `?debug` 會顯示 `object`。B3 的相容層要留意。
- `surface`、道路類別寫成 `toString` 這類字時，回預設值，不會拿到物件原型上的東西。

## 沒做
畫面、手機 FPS、WebGPU／WebGL2：這張不接進遊戲，在 tin-apocalypse#1042 驗收。真手機未測。
