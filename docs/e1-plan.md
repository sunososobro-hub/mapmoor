# E1 方案：圖磚與高度檔的製作工具搬到 mapmoor

**第 1 步已做完（2026-12-31，零差異，見 [`map-tools.md`](map-tools.md)）；第 2 步也做完（2026-12-31 部署並驗過，見 #8）；第 3 步的測試檔已放上（2026-12-31，結果見 #8 和 `map-tools.md`）。第 4 步做到等 owner 在 `map-live` 核准：流程寫好、測試指標和寫入端演練過、線上還沒換（見 #8 和 `map-tools.md`）；第 5 步還沒開始**。依 Tin `main` 的 `70a35d5b` 盤點（2026-12-31），動工前重查。

## 結論

- 玩家讀的網址、桶、檔名都不變。搬的只有「誰來切、誰能寫」。
- 圖磚檔用內容當檔名，寫入端不會覆蓋也不會刪除。玩家看到哪一版，只由 `v/map.json` 這個指標決定。所以切換和退回都只是換指標，不搬檔案。
- 比對新舊工具完全不需要寫入權限，先做；確定一樣才開權限。
- 退回流程（Tin `map` 手動跑、填 `live`）寫好了但**從沒跑過**，切換前要先演練。
- 估計不用多花錢。

## 1. 現況

### 工具（都在 Tin）

| 位置 | 做什麼 | 搬到哪 |
|---|---|---|
| `tools/map/profile.py`、`seawalls.py`、`footprints.py` | 改 planetiler 的切圖設定、挑靠海的堤、補房子輪廓 | mapmoor |
| `tools/map/try.py`、`seawalls_test.py`、`check.mjs` | 假資料試切、規則測試、上傳前抽查 | mapmoor |
| `tools/map/area.json`、`japan.json` | 切圖範圍 | mapmoor |
| `tools/map/upload.py`、`worker.js` | 上傳、寫入端 | mapmoor；Tin 留 `upload.py` 給島用（見「自製島」） |
| `tools/dem/build.py` | 內政部 DTM 切成高度檔 | mapmoor |
| `tools/map/island/` 的 `build`、`pmtiles`、`project`、`check` | 自製島的切檔 | 通用部分搬 mapmoor |
| `tools/map/island/` 的 `shape.json`、`export.mjs`、兩個 `.pmtiles` | 島的資料、從來源檔匯出 | 留 Tin |
| `tools/map/shots.mjs` | 拿建好的遊戲拍對照圖 | 留 Tin |

### 流程（都在 Tin 的 `.github/workflows/`）

| 流程 | 何時跑 | 寫什麼 |
|---|---|---|
| `map` | `main` 上相關檔有變；手動 | 切全台、上傳、**直接換 `v/map.json`**。手動填 `live` 是退回。PR 只試切 |
| `map-japan` | `main` 上 `japan.json` 或流程有變；手動 | 只存檔 |
| `map-island` | `main` 上島的檔有變；手動 | 只存檔；PR 只檢查 |
| `dem` | `main` 上流程檔有變；手動 | 把 `dem-data` 分支的分割檔接起來，只存檔 |
| `map-shots` | 拍圖程式或圖磚讀取有變；手動 | 只寫 Tin 的 `map-shots` 分支，不碰 R2 |

全台一次約 6～8 分鐘（最近兩次實跑）。

### 存放

| 東西 | 名稱 |
|---|---|
| R2 桶 | `tiecuo-tiles`；玩家讀 `map.jovenven.com`，直接讀桶 |
| 寫入端 | Worker `tiecuo-map`，手動部署。線上版和 `tools/map/worker.js` 的雜湊相同 |
| 圖磚、高度檔 | `t/<sha256 前 40 碼>.pmtiles` |
| 上線指標 | `v/map.json`，瀏覽器最多留 60 秒；只管全台圖磚 |

| 線上用的檔 | 檔名 | 誰指定 |
|---|---|---|
| 全台圖磚（395 MB） | `t/0eb74e64…` | `v/map.json` |
| 富士山 | `t/9c16f6ab…` | Tin `Config.FujiMapFile` |
| 全台高度（111 MB） | `t/c13d807c…` | Tin `Config.OwnHeightFile` |
| 島的圖磚、高度 | `t/06923b5e…`、`t/1683df9c…` | Tin `Config.IslandMapFile`、`IslandHeightFile` |

**測試站和正式站讀同一個 `v/map.json`**，換指標會兩邊一起變。

### 誰能寫

- Tin `main` 的 Actions（push、手動、排程）：用 GitHub 當場簽的短期憑證（OIDC），沒有存放密碼。寫入端檢查 repo 名、擁有者編號、分支、事件。任何一支流程都算，沒有限定哪一支。
- Cloudflare 帳號本身：部署 Worker、改桶設定。
- mapmoor：現在不能寫。

### 正在進行的

- tin-apocalypse#1088（線狀防波堤、靠海的堤）已合進 `main`，全台已重切上線。併回 `dev` 的 tin-apocalypse#1090 還開著。**所以 `dev` 還沒有 `seawalls.py`，搬的時候要從 `main` 抄。**
- tin-apocalypse#686（橋的標記）也要改 `profile.py` 並重切，排在 E1 之後，直接在 mapmoor 做。

### 盤點時發現、會影響搬法的事

- `check.mjs` 抽 12 格，範圍大半是海；最近一次全部只比到三十幾個物件。它擋得住「整個壞掉」，證明不了「跟以前一樣」。驗收要另做逐塊比對。
- `check.mjs` 用到 Tin 地圖碼裡的 `pbf/vector_tile.js`；Tin 的 `harbourTags.test.ts` 反過來讀 `profile.py`。總單寫 F1 不用等 E1，但 F1 如果先刪掉這個解碼檔，Tin 的製圖會壞。**E1 沒做完前，F1 要留著它。**
- 寫入端只看檔名格式，不核對內容。上傳壞掉的檔會占住那個檔名，之後重傳會被當成「已經有了」。讀回核對會擋下，不會上線，但那個檔名就卡住了。
- 高度檔的原始 TIF 不在任何 repo；來源網站擋 GitHub 的機器，要用瀏覽器下載。`dem-data` 接起來的雜湊跟線上檔名相同。
- 島的圖磚在另一份副本重切，得到的檔名跟線上完全相同。
- 島的座標有兩份：`tools/map/island/project.mjs` 和 `src/lib/scenery/island.ts`。

## 2. 搬法

每步做完、驗過才進下一步。第 1 步沒有任何寫入權限。

### 開工前

- tin-apocalypse#1090 已併回 `dev`，tin-apocalypse#1081 已關。
- 從這時到第 5 步結束，凍結 Tin 的 `tools/map`、`tools/dem` 和五支流程；要緊急改就先停搬遷。

### 第 1 步：抄過去，逐塊比對（不寫 R2）

動到：只有 mapmoor。

- 從 Tin `main` 原樣抄到 `tools/map`、`tools/dem`，只改路徑。`check.mjs` 改用 mapmoor 自己的解碼檔。規則測試進 `test.yml`。
- 新流程 `map-compare`：手動跑，權限只有 `contents: read`，不能寫 R2。在同一台機器上：
  1. 原始資料只下載一次，兩邊共用（OSM、海岸線、同一版 Overture）。
  2. 舊工具切兩次，當對照：同樣的輸入，它自己每次切的有沒有差。
  3. 新工具切一次，跟舊的逐塊比。
- 新增 `tools/map/compare.mjs`，**全部格子都比，不抽樣**：
  - 格子清單完全相同（最近一次全台 651,157 格）。
  - 每格解壓後的內容相同。位元組不同時，解碼後比每個圖層的物件、欄位和形狀（不管先後順序）。
  - 舊工具自己兩次都有差的格子，另外列出來說明，不能直接算過。
- 富士山同樣做法，只比不存。高度檔：拿得到原始 TIF 就重算，檔名應為 `c13d807c…`；拿不到就用假的 TIF 比新舊兩支程式，紀錄寫「未用原始檔重算」。

完成：三種檔都零差異，比對報告貼在 #8。

### 第 2 步：寫入端開給 mapmoor，只能存檔和寫測試指標

動到：Worker `tiecuo-map`。

- 照第 3 節的表改寫入規則，Tin 原有的權限先完全不動。
- 新增測試指標 `v/map-test.json`，格式跟 `v/map.json` 一樣，遊戲不會讀它。
- 上傳時讓寫入端核對內容和檔名，補掉上面說的漏洞。做不到串流核對就維持讀回核對，並寫明卡住時怎麼處理。（做法見 [`map-tools.md`](map-tools.md)「寫入端」：mapmoor 由 R2 核對；Tin 照舊讀回。）
- 這一步 mapmoor 一律不能寫 `v/map.json`，第 3 節表格的 `map-live` 那一列留到第 4 步。
- 部署後馬上驗：Tin 手動跑 `map-island`，應該回報檔案已存在、什麼都沒變；mapmoor 換 `v/map.json` 要被拒絕。

### 第 3 步：mapmoor 寫到測試路徑

動到：R2 多一個 `t/` 檔和 `v/map-test.json`；線上指標不動。

- mapmoor 的 `map` 流程切好、比對、上傳、讀回核對，再寫 `v/map-test.json`。
- 用 Tin 的 `tools/preview.mjs` 把 `v/map.json` 換成測試指標拍圖（只加測試工具的選項，不改遊戲）。跟線上版同機位比：WebGPU 七個機位、WebGL2 兩個機位，圖要實際看過。`perfgate` 通過。
- 高度檔從 mapmoor 上傳一次，應回報已存在、檔名相同。

### 第 4 步：演練，再切換

動到：`v/map.json`。

- 先照第 4 節在測試指標上演練。
- 先關掉 Tin `map` 的 push 觸發，只留手動退回。**同一時間只能有一個 repo 會自動換版。**
- mapmoor 手動跑「上線」，owner 按核准，`v/map.json` 指到第 3 步驗過的那個檔。不重切，驗過哪個就上哪個。
- 換之前流程先印出舊的 `v/map.json`，退回時直接貼。
- 之後 mapmoor 的 `map`：合併進 `main` 只切到測試指標；上線一律另外手動、要核准。這比現在「合併就上線」多一道關。

### 第 5 步：觀察後收掉 Tin 的舊工具

動到：Tin `main`（走 PR，合完併回 `dev`）、Worker。

- 觀察至少 3 天，而且 mapmoor 完整更新過一次資料。期間 Tin 的退回一直可用。
- 刪 Tin 已搬走的工具，以及 `map`、`map-japan`、`dem` 三支流程。`harbourTags.test.ts` 的檢查搬到 mapmoor。`docs/map-data.md` 的製圖部分搬過來，Tin 留連結。
- 收掉 Tin 換 `v/map.json` 的權限，只留存檔（給島用）。
- `dem-data` 分支留著當備份；同一個檔另放一份到 mapmoor 的 Release，mapmoor 的 `dem` 流程從那裡拿並核對雜湊。

### 自製島

- mapmoor 放通用的切檔工具，傳入形狀、原點、範圍和各種寬度，不認得任何特定的島。
- Tin 留 `shape.json`、匯出程式、成品檔，和一份 `place.json`（原點、範圍、海平面）。`island.ts` 和切檔都讀它，座標從兩份變一份。
- Tin 的 `map-island` 留著，切檔時用固定 commit 的 mapmoor 工具，自己存檔。所以 Tin 要保留「只能存檔」的權限。
- 驗收：重切的檔名仍是 `t/06923b5e…`；`island.test.ts` 通過。
- 改 `island.ts` 要跟 D2（#6）排開，不同時改；其他部分不用等 D2。
- 島可以最後單獨做，不擋全台圖磚。

### 名稱

桶、Worker、網址帶有遊戲名，這次**不改名**：改了要搬 3 GB 以上的檔、改遊戲、讓玩家重抓。之後有第二款遊戲要用時，再另開單談各遊戲自己的指標（`v/<遊戲>.json`）。

## 3. 權限

### 寫入規則

| 來源 | 存 `t/` | `v/map-test.json` | `v/map.json` |
|---|---|---|---|
| Tin `main`，第 2～4 步 | 可 | 不可 | 可（照舊，當退路） |
| Tin `main`，第 5 步後 | 可（島用） | 不可 | 不可 |
| mapmoor `main` 的 `map`、`dem` 流程 | 可 | 只有 `map` 可 | 不可 |
| mapmoor `main` 的 `map` 流程，手動，經 `map-live` 核准 | 可 | 可 | 可 |

- 對 mapmoor 多查三項：repo 編號（改名或重建也冒充不了）、指定的流程檔、上線時的 `map-live` 環境。
- 一樣用短期憑證，不新增任何密碼。
- PR 和 fork 一律不能寫；mapmoor 不使用 `pull_request_target`。

### 只有 owner 能做或能放行的

| 什麼時候 | 事項 |
|---|---|
| 開工前 | 同意這份方案 |
| 第 1 步 | 用瀏覽器下載高度檔的原始 TIF（選做；沒有就用假資料比） |
| 第 2 步前 | 保護 mapmoor 的 `main`（現在沒有保護）：要走 PR、`test` 要綠 |
| 第 2 步前 | 在 mapmoor 建 `map-live` 環境，核准人設自己，只准 `main` |
| 第 2、5 步 | 放行部署 Worker（自己部署，或明確授權工人部署） |
| 第 4 步 | 在 `map-live` 按核准，正式切換 |
| 第 5 步 | 同意收掉 Tin 換版的權限 |

工人用的是 owner 的 GitHub 帳號，所以核准鈕是流程上的關卡，不是技術上的隔離。規則要寫進 `AGENTS.md`：工人不得自己按 `map-live`。

## 4. 退回與演練

### 每一步怎麼退

| 步驟 | 出事時 | 怎麼退 | 影響玩家嗎 |
|---|---|---|---|
| 1 | 比對有差 | 不往下走，修到沒差 | 不會 |
| 2 | Tin 寫不進去，或權限開太大 | 重新部署上一版 Worker | 不會，玩家不經過 Worker |
| 3 | 測試檔有問題 | 不理它；檔案留在 R2，沒有人讀 | 不會 |
| 4 | 地圖壞掉、空白 | 把舊的 `v/map.json` 內容寫回去：mapmoor 的退回；不行就用 Tin 的退回；再不行由 owner 在 Cloudflare 後台改 | 會，見下 |
| 5 | 還是需要舊工具 | 還原 Tin 的 PR，重新部署上一版 Worker | 不會 |

- 換指標後，新開的頁面最多約 1 分鐘讀到舊版；已經開著的頁面要重新整理才會換。舊檔不刪，所以退回後一定讀得到。
- 高度檔、富士山、島不受 `v/map.json` 影響，由 Tin 的設定指定；要退就改回 Tin 的檔名。
- 三種退回要用的內容（舊指標、上一版 Worker、還原的 commit）在動手前就先寫在 #8。

### 演練

| 演練 | 怎麼做 | 算過 |
|---|---|---|
| 測試指標 | 甲檔 → 乙檔 → 甲檔 | 每次讀回的內容正確，記錄花多久 |
| Worker | 部署新版 → 退回舊版 → 再部署新版 | 每次 Tin 跑 `map-island` 都回報已存在；退回後 mapmoor 被拒絕 |
| 正式切換與退回 | 選人少的時段：舊檔 → 新檔 → 用 **Tin 的退回**換回舊檔 → 用 mapmoor 再換成新檔 | 每次 2 分鐘後開正式站（帶 `?nostats=1`）看七個機位，都有路和房子 |

正式演練時玩家不會中斷，因為兩個檔都是完整能用的地圖。

## 5. 風險、費用、工時

### 風險

| 風險 | 程度 | 怎麼擋 |
|---|---|---|
| 新工具切出來的不一樣，沒發現就上線 | 高 | 全部格子比對；上線的就是比過的那個檔 |
| 兩個 repo 都會自動換版，互相蓋掉 | 中 | 切換前先關 Tin 的自動觸發 |
| 寫入端改壞，兩邊都寫不進去 | 中 | 玩家讀取不受影響；先演練 Worker 退回 |
| mapmoor 很多工人會合併，權限變大 | 中 | 合併只到測試指標，上線要核准；先保護 `main` |
| 上游改版：Overture、Geofabrik、海岸線每次抓最新，舊工具也一樣 | 中 | 比對時共用同一份輸入；這次不改抓法 |
| 搬到一半 Tin 又改製圖規則 | 中 | 凍結；抄的 commit 寫進紀錄，切換前再比一次兩邊的檔 |
| 出處標示掉了 | 低 | 下面的清單逐項檢查 |

出處要保留：© OpenStreetMap（ODbL）、Overture、Shi 等人的東亞房子（CC BY 4.0）、內政部 20 m DTM（政府資料開放授權第 1 版）、Terrain Tiles。`profile.py` 會改 planetiler 的檔，搬的時候把它的授權補進 `NOTICE`（Tin 的 `docs/licenses.md` 沒列到）。

### 費用

- GitHub Actions：公開 repo 用標準機器不收費。
- R2：帳號裡目前約 4.8 GB（這個桶約 3.3 GB），每月免費 10 GB。每切一次全台多 0.4 GB；E1 估計多存 1～3 份，最多到約 6 GB，仍在免費額度內。
- 但舊檔從不刪。照這個大小，大約再切 13 次就會超過 10 GB。超過後每 GB 每月 0.015 美元，2027-03-15 起漲為 0.0185 美元（新訂閱從 2027-01-01 起；見 [R2 計價](https://developers.cloudflare.com/r2/pricing/)）。要不要清舊檔另外開單，E1 不刪任何檔。
- 讀取次數不變。網址和檔案讀法都沒改；第一次換檔後玩家要重抓看過的格子，跟現在每次更新一樣。

### 工時（估計，沒有實測）

| 步驟 | 工人 | owner |
|---|---|---|
| 1 | 一輪，多半在等切圖 | 0～10 分鐘（下載 TIF） |
| 2 | 半輪 | 約 15 分鐘 |
| 3 | 一輪，拍圖看圖 | 無 |
| 4 | 半輪 | 約 10 分鐘，要在線上 |
| 5 | 一輪，等 3 天後 | 約 5 分鐘 |
| 自製島 | 半輪到一輪 | 無 |

## 要 owner 決定的

1. 同不同意照這份方案做。可以只先放行第 1 步：它不碰線上、不開權限。
2. 以後更新地圖改成「合併只到測試、上線要按核准」，可以嗎？（建議可以）
3. Worker 由誰部署：owner 自己，還是授權工人。

## 第 1 步查到、後面要用的事

- 同樣的輸入、同一個 planetiler 執行檔，切兩次檔案完全相同。重新建過執行檔，每一格仍相同，但說明欄的建置時間會變，所以整份檔名不同。比對要用 `compare.mjs`，不能只比檔名。
- Tin 的海岸線檔從 2026-12-25 存進快取後沒更新過（快取的名字固定）。用今天的海岸線切，跟線上版差 56 格，全部只差水面。第 3 步拍圖時要看這些海邊；mapmoor 的 `map` 流程每次抓當天的海岸線，不留快取。

## 還沒確認

- 高度檔用原始 TIF 重算是否仍是同一個檔名（取決於套件版本）。
- 目前每月的 R2 讀取次數沒查。
- `map-live` 核准後的憑證欄位：規則照 GitHub 文件的 `environment` 寫，沒有核准就拿不到真的憑證來試，第一次上線時確認。
