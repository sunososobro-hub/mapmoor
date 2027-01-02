# 製圖工具（`tools/map`、`tools/dem`）

全台圖磚、富士山圖磚、高度檔都由這裡做（#8，方案和經過在 [`e1-plan.md`](e1-plan.md)）。Tin 只留自製島的檔和 `map-island` 流程，只能存檔，不能換線上指標。

- **現在線上**：以 `https://map.jovenven.com/v/map.json` 為準。2027-01-02 中午起是 `t/1e3c1705355fb6b34acbd12618ce72ec6286cd41.pmtiles`（資料日期 `2027-01-01T21:22:00Z`，含補的樹林 #121 和林型 #141）。
- **換圖**：先切到測試位置、看過圖，再用 `point` 選 `live`，等 owner 核准才會換。見「換指標」。
- **退回**：貼「現在要退回，貼這段」那一段，要 owner 核准。
- **改製圖規則**：改 `tools/map/`。PR 會用假的一角試切（`map-try`）；不該改到地圖的改動，合併前手動跑 `map-compare`。
- **不看 `v/map.json` 的**：高度檔、富士山、自製島的檔由遊戲的設定指定。切好後把印出的 `stored:` 檔名交給遊戲。

工具抄自 tin-apocalypse `main` 的 `0121c741`。

| 檔 | 做什麼 |
|---|---|
| `tools/map/planetiler.sh` | 建 planetiler，加上 `profile.py` 的內容 |
| `tools/map/cut.sh taiwan`、`cut.sh japan` | 切一份 `map.pmtiles`。`map` 流程的 `area` |
| `tools/map/profile.py`、`seawalls.py`、`footprints.py` | 多收的圖層、靠海的堤、補房子輪廓 |
| `tools/map/woods.py`、`woods_report.py`、`woods_test.py` | 圖上沒標的樹林，只有切全台時用（[`woods.md`](woods.md)） |
| `tools/map/foresttypes.py`、`foresttypes_report.py`、`foresttypes_test.py` | 林型，只有切全台時用。會下載一份 450 MB 的檔，約 7 分鐘（[`forest-types.md`](forest-types.md)） |
| `tools/map/kerbpaint.py`、`kerbpaint_test.py` | 縣市開放的紅線、黃線，只有切全台時用（[`kerb-paint.md`](kerb-paint.md)） |
| `tools/map/try.sh`、`try.py`、`seawalls_test.py`、`check.mjs` | 假資料試切（`map-try`）、規則測試、上傳前抽查 |
| `tools/map/upload.py`、`worker.js` | 上傳、寫入端。`map`、`dem` 流程用 |
| `tools/map/point.py` | 換指標：測試、上線、退回。`map` 流程用；規則測試在 `point_test.py` |
| `tools/map/rights.py` | 問寫入端：`map` 流程的權限對不對。不會寫任何東西 |
| `tools/dem/build.py` | 內政部 DTM 切成高度檔；`fake.py` 做一份假的 DTM 給比對用 |
| `tools/map/compare.mjs` | 兩份 PMTiles 每一格都比 |
| `tools/map/new.sh`、`sizes.mjs` | 這次故意新增了哪些欄和圖層、改了哪些圖層的規則；每一組佔多少 |

## 資料從哪來

1. 下載 [Geofabrik 的台灣檔](https://download.geofabrik.de/asia/taiwan.html)（富士山用日本中部檔），海岸線來自 osmdata.openstreetmap.de，OpenStreetMap 沒畫的房子用 Overture 的輪廓補（`footprints.py`）。
2. 用 [StrandedKitty/planetiler](https://github.com/StrandedKitty/planetiler) 的 `StreetsProfile` 切（縮放 9 到 16），再轉成一個 PMTiles 檔。不能叫它直接寫 PMTiles：第 16 級的編號會溢位，每一格都放錯位置。
3. `check.mjs` 抽 12 格跟 Streets GL 的比，哪一種東西少了三成以上就停，不上傳。

- 資料是 OpenStreetMap 的（ODbL），用到的畫面都要標 © OpenStreetMap，不能拿掉。其他出處見 [`NOTICE`](../NOTICE)。
- 補的房子是 Shi 等人從衛星圖辨識的，[CC BY 4.0](https://doi.org/10.5281/zenodo.8174931)，要標出處。碰到 OpenStreetMap 已經畫的就不補；編號從 4000000000 開始。只有輪廓，沒有樓高。
- 範圍在 `area.json`（含金門、馬祖）、`japan.json`。

## 圖磚裡多收的層

`profile.py` 在 `StreetsProfile` 原有的層之外加的。不認得的遊戲會略過。新增欄位要在 `src/vector/` 的欄位型別表加一行，不然只會在主控台警告、讀不到（`test/profile.test.ts` 會擋）。

| 層 | 縮放 | 收什麼 |
|---|---|---|
| `point` 的 `trafficSignals` | 16 | 紅綠燈 |
| `supply` | 14 | 補給點：醫院、派出所、學校、藥局、超商、水源等 |
| `shops` | 14 | 店家、銀行、車站、加油站等 |
| `harbour` | 16 | `harbourBasin` 港池、`harbourLand` 港區和防波堤（`harbourType`、`surface`） |
| `seaBarrier` | 16 | 靠海的堤，見下 |
| `bridge` | 16 | 橋，見下 |
| `woodFill` | 16 | OpenStreetMap 沒標的樹林，見 [`woods.md`](woods.md) |
| `woodType` | 16 | 哪裡是哪一型的林（闊葉、針葉、竹林……），見 [`forest-types.md`](forest-types.md) |
| `kerbPaint` | 16 | 縣市圖資裡的紅線、黃線（現在只有台北市），見 [`kerb-paint.md`](kerb-paint.md) |
| `highways` 的線多六欄 | 16 | 路名、編號、人行道怎麼標，見下 |
| `landUse`、`park`、`worship`、`crossing`、`gate`、`retainingWall` | 16 | 土地用途、公園、廟和教堂、斑馬線、大門、內陸擋土牆，見下 |
| `lodging` | 14 | 旅宿，見下 |

### 2027-01 補的標籤（#155）

值一律照 OSM 原樣，沒標就沒有那一欄。各開各的圖層，現有的圖層一個物件都沒多；每個圖層都有 `type`、`osmId`、`osmType`。

| 圖層 | `type` | 形狀 | 收什麼 | 其他欄位 |
|---|---|---|---|---|
| `highways` | `path` | 線 | 所有 `highway=*` 的線 | `ref`、`name`、`sidewalk`、`sidewalk:both`、`sidewalk:left`、`sidewalk:right` |
| `landUse` | `landUse` | 面 | `landuse=residential`／`commercial`／`retail`／`industrial` | `landuse` |
| `park` | `park` | 面 | `leisure=park` | — |
| `worship` | `placeOfWorship` | 面、點 | `amenity=place_of_worship`。很多廟只標一個點，所以點也收 | `religion`、`name` |
| `crossing` | `crossing` | 點 | `highway=crossing` | `crossing`、`crossing:markings` |
| `gate` | `gate` | 點 | `barrier=gate`／`lift_gate`／`swing_gate`／`sliding_gate`／`entrance` | `barrier` |
| `retainingWall` | `retainingWall` | 線 | `barrier=retaining_wall`，扣掉已經在 `seaBarrier` 的 | `height`（公尺，小數） |
| `lodging` | `lodging` | 點（面取中心） | `tourism=hotel`／`guest_house`／`hostel`／`apartment` | `tourism`、`name`、`name:en`、`brand`、`brand:en`、`operator` |

- **人行道**：`sidewalkSide` 意思沒變，只認「有」。「明講沒有」看 `sidewalk*` 這四欄；四欄都沒有才是「沒標」。讀取端已經換算成左右兩邊（[`vector.md`](vector.md)）。
- **擋土牆不是圍牆**：它撐住後面的土，不往上長，所以 `type` 另取，不會被當成 `wall` 立起來。靠不靠海只有切台灣時才算，富士山那份全部放在 `retainingWall`。
- **旅宿不放進 `shops`**：遊戲會數 `shops` 有幾間，多了會改到結果。
- **省大小**：`landUse` 是「這一帶是什麼地方」，不是拿來照著蓋的邊界，所以轉角簡化到約 4 公尺、20 × 20 公尺以下的小塊不收；`park` 簡化到約 2 公尺。點只往格子外多收約 9 公尺。
- **多大**：整份檔 445.26 → 460.51 MB（+3.42%），最大的一格（16/54738/28231）171,140 → 174,751 bytes。路名和編號佔 1.58%、土地用途 0.94%、斑馬線 0.30%、廟 0.25%、公園 0.19%、大門 0.11%，旅宿、人行道、擋土牆合計 0.09%。簡化形狀只省 0.01%，因為大多本來就只有幾個角；再省只能少帶路名。
- 舊的讀取端遇到 `ref` 和 `sidewalk*` 會在主控台逐條警告，所以**遊戲先換到會讀的版本，再換圖**。

### 靠海的堤（`seaBarrier`）

| `type` | 形狀 | 收什麼 |
|---|---|---|
| `seaBreakwater` | 線 | `man_made=breakwater` 畫成線的（畫成面的在 `harbour` 層，不重複收） |
| `seaGroyne` | 線、面 | `man_made=groyne`，**只收靠海的**（內陸的是河裡的丁壩，有些整條河堤也掛這個標籤） |
| `seaWall` | 線 | `man_made=dyke`／`embankment`、`barrier=retaining_wall`，**只收靠海的** |

- 欄位：`type`、`width`（公尺，小數）、`surface`、`material`、`osmId`、`osmType`；沒標的欄位就沒有。
- 靠不靠海在切圖前由 `seawalls.py` 算：整條線至少 `NEAR_SEA_SHARE`（一半）的長度離海岸線在 `NEAR_SEA_METERS` 內才算（堤、土堤 100 公尺，擋土牆 40 公尺，突堤 500 公尺）。整條算，所以只有尾端碰到海的河堤不會收。海岸線會伸進河口，所以另外扣掉一半以上在河道中心線（`waterway=river`）`NEAR_RIVER_METERS`（150 公尺）內的。它列出 way 編號，用 `-Dtiecuo.seawalls=` 交給 `StreetsProfile`。

### 橋（`bridge`）

`highway`／`railway` 有 `bridge=*`（`no` 除外）的線。路本身照舊在原來的層，這層只標出哪幾段是橋。

- 欄位：`type`（`bridge`）、`layer`（0 或沒標就沒有）、`width`、`bridge:structure`（照 OSM 的值，沒標就沒有；2027-01-01 以後切的才有，sunososobro-hub/tin-apocalypse#1160）、`osmId`、`osmType`。道路種類用 `osmId` 對原來那條路。
- 跨圖磚的橋會被切開，用 `osmId` 接回來。

## 寫入端（Worker `tiecuo-map`）

2027-01-02 已部署，線上跟 `tools/map/worker.js` 相同，版本 `db982ac1-059e-4047-ad3b-26c398effa88`。上一版是 `0f2e2d62-7771-4533-ade4-b6614f05da7f`（Tin 還能換 `v/map.json`）。以後改 `worker.js`，合併不會自動部署，要照下面「部署與退回」做。

| 誰（都只限 `main`，push、手動、排程） | 存 `t/` | `v/map-test.json` | `v/map.json` |
|---|---|---|---|
| Tin 的任何流程（自製島用） | 可 | 不可 | **不可** |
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

Actions 的 `map` 手動跑，`cut` 打勾，`area` 選 `taiwan`：問權限 → 下載 → 切 → `check.mjs` 抽查 → 跟線上版每一格比 → 上傳、讀回核對 → 寫 `v/map-test.json` → 確認 `v/map.json` 沒變。任何一步不過就停在那裡。

- **跟線上版比**：資料日期相同時，除了 `water` 層都要一樣，而且最多 500 格不同，不然不上傳；日期不同時只印出來參考，看「內容真的變了的有幾格」那張表（`--added-from` 把只有流水編號不同的格子分開）。製圖規則新增欄或圖層時，寫進 `tools/map/new.sh`（變成 `--new-key 層/欄,…` 和 `--new-layer 層,…`）：只有列出來的不算差異，同一個物件的其他欄位、形狀、數量變了，或別的圖層變了，照樣擋；線上版已經有之後，這兩個選項就不起作用。同一段也算出每一組佔多少。
- **這次改了現有圖層的規則**：層名寫進 `tools/map/new.sh` 的 `CHANGED_LAYERS`（變成 `--changed-layer 層,…`）。清單裡的層怎麼不同都不擋，摘要列出幾格、消失和新增幾個物件；清單不空時，海面只差流水編號（形狀和標籤都相同）也不算，形狀真的變了照舊算進 500 格。其他任何一層、任何一格不同照擋，摘要寫是哪一層。**線上換成新圖後要清空**：它不像新欄、新圖層那樣會自己失效。
- **海岸線每次抓當天的**，不留快取（Tin 的快取從 2026-12-25 起沒更新過）。所以跟線上版會差幾十格水面。
- 每切一次 R2 多 0.4 GB，不會自動刪，所以只有手動。上傳失敗先看原因，不要一直重跑。
- 在遊戲裡看：Tin 的 `tools/preview.mjs` 加 `REAL=1 MAP_POINTER=v/map-test.json`。
- **富士山**：`area` 選 `japan`。抽查後只存進 R2，不動任何指標；印出的 `stored:` 檔名填進遊戲的設定。遊戲裡的範圍另外寫，改 `japan.json` 兩邊一起改。
- **高度檔**用 `dem` 流程：從 Tin 的 `dem-data` 分支把兩段接起來，雜湊要是線上那份（`c13d807c…`）才往下，不換任何指標。**`dem-data` 分支不可刪**：高度檔的來源只放在那裡。換新年版：用台灣的瀏覽器從 tgos.tw 下載（擋 GitHub 的機器），`tools/dem/build.py` 切好，分段放進那條分支，改 `dem.yml` 的雜湊。

## 換指標：測試、上線、退回（`map` 流程的 `point`）

不重切，只換指標到 R2 上已經有的檔。Actions 的 `map` 手動跑，`point` 選一個，`pointer` 貼整段指標（`{"file":"t/….pmtiles","area":"taiwan","timestamp":"…"}`）：

| `point` | 換哪個 | 要 owner 核准 | 另外的條件 |
|---|---|---|---|
| `test` | `v/map-test.json` | 不用 | — |
| `live`（上線） | `v/map.json` | 要 | 跟測試指標一樣才換 |
| `back`（退回） | `v/map.json` | 要 | — |

- 摘要先寫現在線上是哪一份，再等核准。**退回就是把那一段貼進 `back`。**
- 等核准的時候線上指標若變了，就不換。條件不符也不換，直接失敗，玩家不受影響。
- 換完讀回核對，再等公開網址變成新的，把秒數寫進摘要。
- `back` 也要核准，而且**還沒在正式站跑過**：演練過的是 Tin 當時的退回流程，那條已收掉。`back` 和 `live` 用同一個核准過的工作、同一段寫入程式，`live` 在正式站跑過；規則測試有顧到 `back`。等不到核准或它失敗，由 owner 在 Cloudflare 後台改 R2 桶 `tiecuo-tiles` 的 `v/map.json`。

### 現在要退回，貼這段

```json
{"file":"t/de723b8249f5033132a96e288555589436af02ad.pmtiles","area":"taiwan","timestamp":"2026-12-31T21:24:20Z"}
```

Actions → `map` → Run workflow，`point` 選 `back`，貼進 `pointer`，等 owner 核准。退完看 `https://map.jovenven.com/v/map.json` 是不是這一段，再重新整理遊戲。下次換圖後，要把這一段改成換圖前的那一份。

這一份有補的樹林，沒有林型，資料日期早一天。更早的幾份，檔都還在 R2：

| 檔 | 資料日期 | 是什麼 |
|---|---|---|
| `t/bb34b0877b95680eccafd470b2f51c8f53acde81.pmtiles` | `2026-12-31T21:24:20Z` | 還沒補樹林 |
| `t/443ffa3533318a506c0694748f974103bdc17519.pmtiles` | `2026-12-30T21:21:26Z` | 多了 `bridge:structure` |
| `t/3cf8514b9f0c18c4552dc732ef000c6ed0b04485.pmtiles` | `2026-12-30T21:21:26Z` | 本庫切的第一份，沒有 `bridge:structure` |
| `t/9e8e6d0c7f4d4248e6861f51ad78bb618e0299f1.pmtiles` | `2026-12-30T21:21:26Z` | Tin 切的最後一份 |
| `t/0eb74e648bad9b20f83b329d83bd6810c0214645.pmtiles` | `2026-12-30T21:21:26Z` | 還沒有 `bridge` 層 |
| `t/82c86e28927692d1f636e4fffd306a8378d0f144.pmtiles` | `2026-12-30T21:21:26Z` | 還沒有 `seaBarrier` 層 |
| `t/358ff08c90b969aba976e8404938bb3a3756fe5c.pmtiles` | `2026-12-24T21:21:14Z` | 2025-12-25 起用的那份 |

### 2027-01-01 切的新圖（1 月 2 日凌晨上線，同日再換成補樹林的那份）

[執行](https://github.com/sunososobro-hub/mapmoor/actions/runs/53140915223)：`t/bb34b0877b95680eccafd470b2f51c8f53acde81.pmtiles`，資料日期 `2026-12-31T21:24:20Z`。跟 `t/443ffa35…` 比，兩邊都是 651,157 格：

- 76,485 格位元組相同，574,400 格只有流水編號不同，**內容真的變了的 272 格**。
- 流水編號：補的房子照順序編號，海岸的水也是，前面少一個，後面全部重編。原本的報告因此會說房子差 272 萬個。`--added-from` 就是把它們分開。
- 272 格主要是路和鐵路（211 格）、橋（65 格）、房子（27 格）。抽 9 格把新舊輪廓疊起來看過，都是正常的圖資編輯。
- 在正式站上看過（只在拍圖的瀏覽器裡換指標），[圖在這](shots/e1-new-data.jpg)（地圖資料 © OpenStreetMap 貢獻者）：上兩列左是 `t/443ffa35…`、右是新圖，台北 101 和碧潭；最下面是新圖的南方澳、WebGL2 的 101。沒有破圖；左上少的樹籬是沒載完。紅字是雲端連不到外部的地形圖，跟圖磚無關。真手機未測。
- **一次只拍一張**：軟體渲染同時跑兩個瀏覽器時，等 230 秒仍可能只有空地，看起來像壞掉。

### 退回演練

- **測試指標**（2026-12-31）：甲 → 乙 → 甲，寫入加讀回不到 2 秒，公開網址約 2 秒後是新的。瀏覽器自己最多再留 60 秒。
- **寫入端**（2026-12-31）：新版 → 退回舊版 → 新版，用部署 API 指回版本編號，一次就成。
- **正式站**（2027-01-01，用 Tin 當時的退回流程）：`t/443ffa35…` → `t/3cf8514b…` → `t/443ffa35…`。第一次失敗：Tin 的流程引入 `upload.py` 時它自己跑了起來，指標沒送出去；修好後（sunososobro-hub/tin-apocalypse#1341）成功。從按下到公開網址變新的，去程 201 秒（多半在等 GitHub 派機器）、回程 42 秒。**沒演練過的退回不能當成有退路。** 這條路在第 5 步收掉，之後只剩本庫的 `back`，它還沒在正式站跑過。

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

改了工具，想確定地圖沒有跟著變：在自己的分支手動跑 `map-compare`，`old` 填要比的舊版（預設 `main`）。只有讀取權限，不能寫 R2。同一台機器、同一份原始資料：舊工具切兩次、新工具切一次，結果在該次執行的摘要。本來就要多的欄和圖層，`new_key`、`new_layer` 填 `tools/map/new.sh` 裡的那兩行。

每一格分四種：位元組相同、只有壓縮不同、只有順序不同、內容不同。內容不同、少一格、多一格都算失敗；舊工具自己兩次就不同的格子也算失敗，要查原因。新圖磚沒有 `bridge` 層也算失敗。

| 日期 | 比什麼 | 結果 |
|---|---|---|
| [2026-12-31](https://github.com/sunososobro-hub/mapmoor/actions/runs/52931327926) | Tin `70a35d5b` → 本庫 | 全台 651,157 格、富士山 3,824 格、高度檔（假資料，**未用原始檔重算**）126 格，位元組全同 |
| [2026-12-31](https://github.com/sunososobro-hub/mapmoor/actions/runs/52941076002) | Tin `0121c741`（多了 `bridge` 層）→ 本庫 | 同上，位元組全同 |
| 2027-01-01 | 本庫 `main` → 第 5 步的分支 | 全台 651,157 格、富士山、高度檔（假資料），逐格相同 |
| [2027-01-02](https://github.com/sunososobro-hub/mapmoor/actions/runs/53207482639) | 同上，含補的樹林 | 全台 651,159 格、富士山 3,824 格、高度檔（假資料）126 格，逐格相同 |
| [2027-01-02](https://github.com/sunososobro-hub/mapmoor/actions/runs/53259413645) | 本庫 `main` → 補標籤的分支（#155） | 全台 651,165 格：64,016 格只多了列出來的欄和圖層，**其他內容不同 0 格**；多出 74 格，只有新圖層。富士山、高度檔（假資料）同樣沒有別的差別 |
