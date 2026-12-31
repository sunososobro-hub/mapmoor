# mapmoor

把 OpenStreetMap 資料變成遊戲地圖的共用程式。

## 目前狀態

**只有架構，程式還在 Tin（[tin-apocalypse](https://github.com/sunososobro-hub/tin-apocalypse)），尚無可用的發布版本。**

## 四個 repo 的分工

| Repo | 負責 |
|---|---|
| mapmoor | OSM 解析、圖磚、道路幾何、地形、建物生成及材質分類 |
| [meshmoor](https://github.com/sunososobro-hub/meshmoor) | 模型、貼圖、烘焙、LOD |
| [partmoor](https://github.com/sunososobro-hub/partmoor) | Shader、光影及通用渲染 |
| [tin-apocalypse](https://github.com/sunososobro-hub/tin-apocalypse) | 遊戲玩法、場景參數及整合 |

搬遷順序見 [`docs/migration-plan.md`](docs/migration-plan.md)。

mapmoor 只決定「這塊是什麼材質」，輸出材質分類代號和幾何資料；貼圖、畫法和參數不放這裡。

## 之後怎麼載入

第一個版本發布後，遊戲以線上版本優先載入，載不到時用遊戲內同版的本地副本。網址和版本寫法到時寫在這裡。

## 授權與出處

程式為 [MIT](LICENSE)。日後搬入的程式源自 [streets.gl](https://github.com/StrandedKitty/streets-gl)（MIT，© StrandedKitty）；地圖資料來自 © OpenStreetMap contributors（ODbL）。詳見 [NOTICE](NOTICE)。
