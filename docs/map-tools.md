# 製圖工具（`tools/map`、`tools/dem`）

**2026-12-31 21:25（台北）起，玩家看到的全台圖磚由這裡切**（搬遷第 4 步，[`e1-plan.md`](e1-plan.md)、#8）。Tin 不再自己切、也不再自己換版，只留手動退回。

- **現在線上**：`t/3cf8514b9f0c18c4552dc732ef000c6ed0b04485.pmtiles`。以 `https://map.jovenven.com/v/map.json` 為準。
- **換圖**：先切到測試位置、看過圖，再用 `point` 選 `live`，等 owner 核准才會換。見「換指標」。
- **退回**：貼「現在要退回，貼這段」那一段，約 1～2 分鐘。
- **改製圖規則**：改這裡，不改 Tin。Tin 的舊工具凍結到第 5 步刪掉；`map-compare` 會先核對兩邊的檔一樣，所以這裡一改，它就會失敗，這是正常的。
- **跟 Tin 凍結的那份不同的地方**：`profile.py`、`try.py` 的 `bridge` 層多一個 `bridge:structure`（照 OSM 的值，沒標就沒有；sunososobro-hub/tin-apocalypse#1160）。2027-01-01 以後切的圖磚才有。
- **沒有換的**：高度檔、富士山、自製島的檔由 Tin 的設定指定，不看 `v/map.json`。高度檔仍是原本 Tin 上傳的那份。

抄自 tin-apocalypse `main` 的 `0121c741`（先抄 `70a35d5b`，再補抄 `profile.py`、`try.py` 的 `bridge` 層，sunososobro-hub/tin-apocalypse#686）。除了 `check.mjs` 的解碼檔改用本庫的 `src/vector/`，以及 `worker.js`、`upload.py`，其他檔位元組不變；`map-compare` 每次都會核對。

| 檔 | 做什麼 |
|---|---|
| `tools/map/planetiler.sh` | 建 planetiler，加上 `profile.py` 的內容 |
| `tools/map/cut.sh taiwan`、`cut.sh japan` | 切一份 `map.pmtiles`。步驟同 Tin 的 `map`、`map-japan` 流程 |
| `tools/map/profile.py`、`seawalls.py`、`footprints.py` | 多收的圖層、靠海的堤、補房子輪廓 |
| `tools/map/woods.py`、`woods_report.py`、`woods_test.py` | 圖上沒標的樹林，只有切全台時用（[`woods.md`](woods.md)） |
| `tools/map/try.py`、`seawalls_test.py`、`check.mjs` | 假資料試切、規則測試、上傳前抽查 |
| `tools/map/upload.py`、`worker.js` | 上傳、寫入端。`map`、`dem` 流程用 |
| `tools/map/point.py` | 換指標：測試、上線、退回。`map` 流程用；規則測試在 `point_test.py` |
| `tools/map/rights.py` | 問寫入端：`map` 流程的權限對不對。不會寫任何東西 |
| `tools/dem/build.py` | 內政部 DTM 切成高度檔；`fake.py` 做一份假的 DTM 給比對用 |
| `tools/map/compare.mjs` | 兩份 PMTiles 每一格都比 |
| `tools/map/old-steps.sh` | 只給 `map-compare` 用：直接執行 Tin 流程裡的步驟原文 |

## 寫入端（Worker `tiecuo-map`）

**2026-12-31 已部署，線上跟 `tools/map/worker.js` 相同**（版本 `0f2e2d62-7771-4533-ade4-b6614f05da7f`；上一版是 `cc986d2b-a613-420f-8d85-9793e36e214a`，mapmoor 還不能上線；再前一版 `e6f135fb-e98a-40f2-abaa-5e80f21b6be2`，只認 Tin）。以後改 `worker.js`，合併不會自動部署，要照下面「部署與退回」做，再改這一句。

| 誰（都只限 `main`，push、手動、排程） | 存 `t/` | `v/map-test.json` | `v/map.json` |
|---|---|---|---|
| Tin 的任何流程（照舊） | 可 | 不可 | 可 |
| mapmoor 的 `map` 流程 | 可 | 可 | **不可** |
| 同上，手動，而且 owner 在 `map-live` 核准過的那個工作 | 可 | 可 | 可 |
| mapmoor 的 `dem` 流程 | 可 | 不可 | **不可** |
| 其他流程、PR、fork、別的庫 | 不可 | 不可 | 不可 |

- 用 GitHub 當場簽的短期憑證，沒有密碼。對 mapmoor 另外查庫的編號和流程檔，所以 `map.yml`、`dem.yml` 不能改名。
- `v/map-test.json` 格式跟 `v/map.json` 相同，遊戲不會讀。`upload.py` 只寫這個。
- 流程裡只有 `map.yml` 的 `approved` 工作能寫 `environment: map-live`，其他一律不准寫 `environment:`（測試會擋）：環境不存在時，GitHub 會自動建一個沒有核准人的。

### 上傳時核對內容

mapmoor 上傳要附整份檔的 sha256。檔案先放 `u/`，再由 R2 核對 sha256 後存成 `t/`；不符就不存，檔名不會被壞檔占住，重傳即可。成功後寫入端刪掉自己放的 `u/` 暫存檔；`t/` 和 `v/` 仍然不會刪。失敗留下的暫存檔沒有人讀，下次上傳同一個檔會蓋掉。

由 R2 核對而不是 Worker 自己算，是因為免費方案每次只有 10 ms CPU，算不完 400 MB。本機的 Workers 執行環境試過 120 MB，線上 398 MB 也過了（2026-12-31）。

Tin 的 `upload.py` 不送 sha256，走原本的路：直接存成 `t/`，再讀回比對。讀回不符時不會上線，但那個檔名會卡住。遇到時：重切一次（建置時間不同，檔名就不同），或由 owner 在 Cloudflare 後台刪掉那個壞檔。

### 部署與退回

1. `gh api repos/sunososobro-hub/mapmoor/branches/main --jq .protected` 要是 `true`，而且單上有 owner 放行。
2. 核對線上版跟預期的檔雜湊相同，把線上的版本編號寫在單上，記下 `v/map.json` 的內容。
3. 只換程式內容，不動 R2 的綁定（Cloudflare API `PUT /accounts/{帳號}/workers/scripts/tiecuo-map/content`）。
4. 驗：Tin 手動跑 `map-island`，應回報 `stored:` 和原本的兩個檔名；mapmoor 手動跑 `map`（`cut` 不勾，只問權限），每行都要 `ok`；`v/map.json` 前後相同。
5. 不對就退回：Cloudflare 後台 Workers → `tiecuo-map` → Deployments → 選上一版 Rollback，或 API `POST …/tiecuo-map/deployments`，內容 `{"strategy":"percentage","versions":[{"version_id":"上一版編號","percentage":100}]}`。玩家讀圖不經過 Worker，不受影響。

## 切一份放到測試位置（`map` 流程）

Actions 的 `map` 手動跑，`cut` 打勾：問權限 → 下載 → 切 → `check.mjs` 抽查 → 跟線上版每一格比 → 上傳、讀回核對 → 寫 `v/map-test.json` → 確認 `v/map.json` 沒變。任何一步不過就停在那裡。

- **跟線上版比**：資料日期相同時，除了 `water` 層都要一樣，而且最多 500 格不同，不然不上傳；日期不同時只印出來參考。製圖規則新增一欄時用 `--new-key 層/欄` 講明是哪一欄（現在是 `bridge/bridge:structure`）：只有那一欄不算差異，同一個物件的其他欄位、形狀、數量變了照樣擋；線上版已經有那一欄之後，這個選項就不起作用。
- **海岸線每次抓當天的**，不留快取（Tin 的快取從 2026-12-25 起沒更新過）。所以跟線上版會差幾十格水面。
- 每切一次 R2 多 0.4 GB，不會自動刪，所以只有手動。上傳失敗先看原因，不要一直重跑。
- 在遊戲裡看：Tin 的 `tools/preview.mjs` 加 `REAL=1 MAP_POINTER=v/map-test.json`。
- 高度檔用 `dem` 流程：從 Tin 的 `dem-data` 分支接起來，雜湊要是線上那份（`c13d807c…`）才往下，不換任何指標。

## 換指標：測試、上線、退回（`map` 流程的 `point`）

不重切，只換指標到 R2 上已經有的檔。Actions 的 `map` 手動跑，`point` 選一個，`pointer` 貼整段指標（`{"file":"t/….pmtiles","area":"taiwan","timestamp":"…"}`）：

| `point` | 換哪個 | 要 owner 核准 | 另外的條件 |
|---|---|---|---|
| `test` | `v/map-test.json` | 不用 | — |
| `live`（上線） | `v/map.json` | 要 | 跟測試指標一樣才換；Tin 的 `map` 不會再自己換版，也沒有還沒跑完的 |
| `back`（退回） | `v/map.json` | 要 | — |

- 摘要先寫現在線上是哪一份，再等核准。**退回就是把那一段貼進 `back`。**
- 等核准的時候線上指標若變了，就不換。條件不符也不換，直接失敗，玩家不受影響。
- 換完讀回核對，再等公開網址變成新的，把秒數寫進摘要。
- `back` 也要核准。等不到的話，Tin 的 `map` 手動跑、填 `live` 可以直接換回去，不用核准；再不行由 owner 在 Cloudflare 後台改 `v/map.json`。

### 現在要退回，貼這段

```json
{"file":"t/9e8e6d0c7f4d4248e6861f51ad78bb618e0299f1.pmtiles","area":"taiwan","timestamp":"2026-12-30T21:21:26Z"}
```

這是 2026-12-31 換圖前的那一份（Tin 切的），檔還在 R2。兩條路，貼的內容一樣：

1. 不用等核准：Tin 的 Actions → `map` → Run workflow，選 `main`，貼進 `live`。
2. mapmoor 的 Actions → `map`，`point` 選 `back`，貼進 `pointer`，等 owner 核准。

退完看 `https://map.jovenven.com/v/map.json` 是不是這一段，再重新整理遊戲。下次換圖後，要把這一段改成換圖前的那一份。

### 2026-12-31 的演練

- **測試指標**：甲 → 乙 → 甲（[去](https://github.com/sunososobro-hub/mapmoor/actions/runs/52960742915)、[回](https://github.com/sunososobro-hub/mapmoor/actions/runs/52960843677)），寫入加讀回不到 2 秒，公開網址約 2 秒後是新的。瀏覽器自己最多再留 60 秒。
- **寫入端**：新版 → 退回 `e6f135fb…` → 新版。Tin 三次都回報原本的兩個檔名；退回時 mapmoor 全部被拒絕，換回後恢復。退回用部署 API 指回版本編號，一次就成。
- **`map-live` 會停下來等核准**，核准人是 owner。核准後的憑證在當天第一次上線時用過，通過。
- 正式切換做過了，見下面。**正式退回還沒演練**，要 owner 再核准一次，步驟：Tin 的 `map` 貼上面那段 → 2 分鐘後看站 → mapmoor 的 `map` 選 `live`、貼現在線上這份的指標 → owner 核准 → 再看站。

### 2026-12-31 換上線

[執行](https://github.com/sunososobro-hub/mapmoor/actions/runs/52960986611)：`v/map.json` 由 `t/9e8e6d0c…` 換成 `t/3cf8514b…`，寫入加讀回 1.7 秒，公開網址 2 秒後是新的。

換完看過正式站（`?nostats=1`，圖磚確認讀的是 `t/3cf8514b…`），[圖在這](shots/e1-live.jpg)（地圖資料 © OpenStreetMap 貢獻者）：

- **WebGPU 七個、WebGL2 兩個機位**：該有的路、房子、樹都在，沒有破圖，跟第 3 步的測試圖一致。差的是遊戲後來改的水色，和只有正式站看得到的地標模型。
- **海邊三處**（苗栗、七股、基隆）：沒有破圖；苗栗、基隆的水線跟測試版一致，七股換了機位，水線跟圖磚的輪廓相符。
- **沒載完會像破圖**：軟體渲染等 60～120 秒時，綠島後方的港區、基隆的水面都少一塊；WebGL2 的 101 等 200 秒仍少人行道，等 260 秒才齊。看到缺東西先等久一點重拍，再用舊指標對照，不要急著退回。
- **沒看到的**：雲端連不到線上模型庫，用的是遊戲自帶的副本；自己的高度檔沒有的地方（海、富士山）當成 0 m。桌機顯卡和真手機的 FPS 沒量，真手機未測。

### 2026-12-31 第一次的結果

[執行](https://github.com/sunososobro-hub/mapmoor/actions/runs/52946961462)：切圖約 4 分半，上傳加讀回 68 秒，一次成功，沒有重傳。

- 測試指標：`t/3cf8514b9f0c18c4552dc732ef000c6ed0b04485.pmtiles`（398 MB）。另外從公開網址下載，雜湊相符。
- 跟線上版（`t/9e8e6d0c…`）比：651,157 格中 651,101 格位元組相同，56 格不同，全部只差 `water` 層。
- 56 格都把新舊水面輪廓疊起來看過：海灘、沙洲、港邊的小修。單格最大約 4.3 公頃（廈門一側），台灣本島最大約 3.2 公頃（苗栗海邊）。
- 高度檔（[執行](https://github.com/sunososobro-hub/mapmoor/actions/runs/52946964390)）：回報已存在，沒有寫入。
- `v/map.json` 前後相同。
- 前後圖：WebGPU 七個、WebGL2 兩個機位一樣，海邊三處只有水線移動（sunososobro-hub/tin-apocalypse#1133）。

## 比對

Actions 的 `map-compare` 手動跑。只有讀取權限，不能寫 R2。同一台機器、同一份原始資料：舊工具切兩次、新工具切一次，結果在該次執行的摘要。

每一格分四種：位元組相同、只有壓縮不同、只有順序不同、內容不同。內容不同、少一格、多一格都算失敗；舊工具自己兩次就不同的格子也算失敗，要查原因。新圖磚沒有 `bridge` 層也算失敗。

### 2026-12-31 補抄 `bridge` 層後的結果（以這次為準）

對 Tin `0121c741` 的工具，[一次](https://github.com/sunososobro-hub/mapmoor/actions/runs/52941076002)：

| 檔 | 格數 | 舊 → 新 | 舊切兩次 | 新圖磚的 `bridge` 層 |
|---|---|---|---|---|
| 全台圖磚 | 651,157 | 位元組全同 | 位元組全同 | 28,633 格、88,778 個物件 |
| 富士山圖磚 | 3,824 | 位元組全同 | 位元組全同 | 491 格、1,278 個物件 |
| 高度檔（假資料，**未用原始檔重算**） | 126 | 位元組全同 | 位元組全同 | — |

`bridge` 只在第 16 級；跨格的橋每格各算一個。跟線上版（Tin 同一天重切、已有 `bridge`）比，仍是 56 格只差水面，原因見下。

### 2026-12-31 第一次的結果（還沒有 `bridge` 層）

對 Tin `70a35d5b` 的工具，[跑兩次](https://github.com/sunososobro-hub/mapmoor/actions/runs/52931327926)都一樣：

| 檔 | 格數 | 舊 → 新 | 舊切兩次 |
|---|---|---|---|
| 全台圖磚 | 651,157 | 位元組全同 | 位元組全同 |
| 富士山圖磚 | 3,824 | 位元組全同 | 位元組全同 |
| 高度檔（假資料，**未用原始檔重算**） | 126 | 位元組全同 | 位元組全同 |

跟線上版（同一天的 OSM 資料）比，651,101 格位元組相同，56 格只差水面：線上版用的海岸線是 12-25 的快取，這次是當天的。12-25 那份檔拿不到，沒有用它重切驗證。
