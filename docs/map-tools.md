# 製圖工具（`tools/map`、`tools/dem`）

**現在線上的圖磚和高度檔還是由 Tin 切、由 Tin 上傳。** 這裡的是搬遷第 1 步抄來比對用的（[`e1-plan.md`](e1-plan.md)、#8），只切、不上傳。切換前要改製圖規則，仍改 Tin，再補抄過來重比。

抄自 tin-apocalypse `main` 的 `70a35d5b`。除了 `check.mjs` 的解碼檔改用本庫的 `src/vector/`，其他檔位元組不變；`map-compare` 每次都會核對。

| 檔 | 做什麼 |
|---|---|
| `tools/map/planetiler.sh` | 建 planetiler，加上 `profile.py` 的內容 |
| `tools/map/cut.sh taiwan`、`cut.sh japan` | 切一份 `map.pmtiles`。步驟同 Tin 的 `map`、`map-japan` 流程 |
| `tools/map/profile.py`、`seawalls.py`、`footprints.py` | 多收的圖層、靠海的堤、補房子輪廓 |
| `tools/map/try.py`、`seawalls_test.py`、`check.mjs` | 假資料試切、規則測試、上傳前抽查 |
| `tools/map/upload.py`、`worker.js` | 上傳、寫入端。**沒有流程會執行，也還沒有寫入權限** |
| `tools/dem/build.py` | 內政部 DTM 切成高度檔；`fake.py` 做一份假的 DTM 給比對用 |
| `tools/map/compare.mjs` | 兩份 PMTiles 每一格都比 |
| `tools/map/old-steps.sh` | 只給 `map-compare` 用：直接執行 Tin 流程裡的步驟原文 |

## 比對

Actions 的 `map-compare` 手動跑。只有讀取權限，不能寫 R2。同一台機器、同一份原始資料：舊工具切兩次、新工具切一次，結果在該次執行的摘要。

每一格分四種：位元組相同、只有壓縮不同、只有順序不同、內容不同。內容不同、少一格、多一格都算失敗；舊工具自己兩次就不同的格子也算失敗，要查原因。

### 2026-12-31 的結果

對 Tin `70a35d5b` 的工具，[跑兩次](https://github.com/sunososobro-hub/mapmoor/actions/runs/52931327926)都一樣：

| 檔 | 格數 | 舊 → 新 | 舊切兩次 |
|---|---|---|---|
| 全台圖磚 | 651,157 | 位元組全同 | 位元組全同 |
| 富士山圖磚 | 3,824 | 位元組全同 | 位元組全同 |
| 高度檔（假資料，**未用原始檔重算**） | 126 | 位元組全同 | 位元組全同 |

跟線上版（同一天的 OSM 資料）比，651,101 格位元組相同，56 格只差水面：線上版用的海岸線是 12-25 的快取，這次是當天的。12-25 那份檔拿不到，沒有用它重切驗證。
