# 發布、載入、退版

## 載入
遊戲內放一份 `dist/`（本地副本），主執行緒和 Worker 都從裡面的 `loader.js` 進來：

```js
// 主執行緒，在任何用到 mapmoor 的程式之前
const map = await loadMapmoor({
  channel: 'tiecuo',            // versions.json 裡的名字；Preview 站用 'preview'
  needs: ['mapmoorInfo'],       // 遊戲用到的每個函式
  local: localText,             // 本地 mapmoor.js 的文字（webpack 用 asset/source）
  pin: {commit, build},         // 選填：讀不到版本清單時用的線上版
  workers: [worker1, worker2]
});
console.info('Mapmoor source:', map.commit ?? 'local', map.build, map.onlineError ?? '');

// Worker，放在最上面，早於自己的 message 監聽
const map = await receiveMapmoor({needs: ['mapmoorInfo']});
```

慢的電腦和偶發失敗（預設都不開，行為和以前一樣）：

- `waitForWorkers: true`：慢不等於壞。本地副本和後加的 Worker 一直等到回答為止（`workerTimeoutMs` 不用）；只有真的錯才算失敗：回報錯誤、`build` 不符、缺函式，或 Worker 發出 `error`（腳本壞了）。畫面上要不要提示「比平常久」由遊戲決定。
- `retryWaitsMs: [2000, 6000]`：線上和本地都失敗時，等這麼久再照同樣順序試一輪，每個數字一次；用完才 reject。
- `newWorkers: () => workers`：重試前先停掉失敗的 Worker，改用這裡給的（例如重開過的）。沒給就拿原來的再問一次。

- 順序：`versions.json` 指定的版本 →（清單讀不到或沒指定）`pin` → 本地副本。
- 版本清單最多等 5 秒，線上整體最多 12 秒，Worker 接本地副本最多 5 秒。
- 程式只由主執行緒下載一次，把同一份文字交給每個 Worker。每一邊執行後回報 `build`，全部一致才開始用。
- 斷線、逾時、缺檔、`build` 不符、缺少 `needs` 裡的函式、任一 Worker 跑不起來：整局（含所有 Worker）改用本地副本，原因在 `onlineError`。
- 改用本地副本後還是有 Worker 不一致：`loadMapmoor` 和 `receiveMapmoor` 都會 reject，不會混版開局。
- 開局後不換版。後來才開的 Worker 用 `map.addWorker(worker)`，版本不同會被擋下。
- `needs` 沒列到的函式，TypeScript 不讓你呼叫。遊戲多用一個函式時會被迫補上，線上版缺它就退回本地副本。

## 版本
- `build` 是程式內容算出來的 16 碼；內容一樣，`build` 就一樣。`commit` 是 CDN 抓檔用的。
- **Preview**：`main` 的測試全綠後，CI 自動把 `channels` 分支的 `preview.json` 指到那個 commit。這個分支只給 CI 寫。
- **正式版**：鎖在 `versions.json`，只會因為合併 PR 而改變。`null` 表示還沒有驗收過的版本，遊戲會用 `pin` 或本地副本。

換版或退版（退版就是填上一個 commit；`none` 是取消指定）：

```
node scripts/release.mjs tiecuo <commit>
```

再把 `versions.json` 開 PR。不要手改。遊戲不用重新部署，重開就會用到。

## CI 會擋什麼
- `dist/` 沒有跟著 `src/` 重建。
- 要發布的 commit 缺檔、檔案被手改、`build` 對不上，或不在 `main` 上。
- 公開的名字不見了。
- 真的 CDN 載不到這個 commit（`online`）。

CI 看不到遊戲實際用了哪些函式。遊戲接上時要有一個測試，用自己的 `needs` 檢查線上版（同 tin-apocalypse#1022 的做法）。
