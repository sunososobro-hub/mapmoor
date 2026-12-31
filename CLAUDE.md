# 規則（給所有代理）

- 這裡只放地圖資料轉成幾何和分類的程式；玩法和參數數值留在遊戲，貼圖和模型在 meshmoor，shader 在 partmoor。
- 搬到哪裡看 README「目前狀態」，其他地圖程式還在 Tin。沒有搬遷單就不要把程式搬進來；不可兩邊各改一份。
- **已經公開的名字、參數、預設值、回傳形狀不能改名、刪掉或換意思，只能新增。**
- 改 `src/` 後 `npm run build`，`dist/` 一起提交，`npm test` 和 `npm run test:browser` 都要過。
- 正式版只用 `node scripts/release.mjs` 換，走 PR；不要手改 `versions.json`，不要碰 `channels` 分支。見 `docs/release.md`。
- `src/lib/math` 的處理見 `docs/math.md`。
- 保留原作者的版權聲明（見 `NOTICE`）；OpenStreetMap 標示不能拿掉。
- 每個搬遷階段都要附前後畫面與效能比較；手機 FPS、幀時間不得退化；WebGPU 與 WebGL2 都要能跑。
- 這是公開 repo：不放金鑰、token、私人遊戲的程式碼或內部資訊。

## AI 派工限制（必讀）
開單、接單、認領或修 PR 前先讀根目錄 `AGENTS.md`，依模型家族專用標記及工作邊界挑單。另一家族的專用單不得實作；此規則同樣適用自動工人與臨時接手。其他既有規則不變。
