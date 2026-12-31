# mapmoor

把 OpenStreetMap 資料變成遊戲地圖的共用程式。

## 目前狀態

**只有套件骨架、載入方式和一個示範函式（`mapmoorInfo`）。地圖程式還在 Tin（[tin-apocalypse](https://github.com/sunososobro-hub/tin-apocalypse)），還沒有遊戲接上。**

## 四個 repo 的分工

| Repo | 負責 |
|---|---|
| mapmoor | OSM 解析、圖磚、道路幾何、地形、建物生成及材質分類 |
| [meshmoor](https://github.com/sunososobro-hub/meshmoor) | 模型、貼圖、烘焙、LOD |
| [partmoor](https://github.com/sunososobro-hub/partmoor) | Shader、光影及通用渲染 |
| [tin-apocalypse](https://github.com/sunososobro-hub/tin-apocalypse) | 遊戲玩法、場景參數及整合 |

搬遷順序見 [`docs/migration-plan.md`](docs/migration-plan.md)。

mapmoor 只決定「這塊是什麼材質」，輸出材質分類代號和幾何資料；貼圖、畫法和參數不放這裡。

## 怎麼載入

線上版本優先，載不到就用遊戲內的本地副本；主執行緒和 Worker 一定是同一版。用法、換版、退版見 [`docs/release.md`](docs/release.md)。

## 開發

```
npm ci
npm run build          # src/ → dist/，dist/ 要一起提交
npm test               # 型別、dist/ 是否最新、發布檢查、單元測試
npm run test:browser   # 真的 Chromium：主執行緒＋兩種 Worker，WebGPU 和 WebGL2
npm run test:online    # 從真的 CDN 載入目前這個 commit（要先推上去）
```

## 授權與出處

程式為 [MIT](LICENSE)。日後搬入的程式源自 [streets.gl](https://github.com/StrandedKitty/streets-gl)（MIT，© StrandedKitty）；地圖資料來自 © OpenStreetMap contributors（ODbL）。詳見 [NOTICE](NOTICE)。
