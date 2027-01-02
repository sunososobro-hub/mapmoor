# 一個地方的色調線索（tin-apocalypse#1395）

只給數字，要變成什麼顏色由遊戲決定。全部是算好的一小份資料，跟程式一起走，不用另外下載，也不定時更新。

| 函式 | 回傳 |
|---|---|
| `getYearlyRain(lat, lon)` | 一年平均多少毫米的雨；離測站 100 公里以上回 `null`（馬祖、日本） |
| `getHarbourLight(lat, lon)` | `{light, weight}`：港區的地從天上看有多亮，1 是全台的中位數（線性的反射率；sRGB 的顏色照它的 2.2 次方根變）；`weight` 0～1 是這個數有多少根據，離開港區漸漸變 0，不會有一條線 |
| `getToneSources()` | 要標在畫面或授權頁上的出處 |

用法：`1 + (light ** (1 / 2.2) - 1) * weight`，再乘上自己的強度和上下限。

## 雨量
- 中央氣象署公布的測站年平均雨量，25 站，1991～2020（新竹 1992 起）：https://www.cwa.gov.tw/V8/E/C/Statistics/MonthlyMean/MOD/Taiwan_precp.html ；金門 1093.2 毫米，2004～2013：https://www.cwa.gov.tw/V8/C/A/organ/46711.html 。網站資料依「政府網站資料開放宣告」可以改作，要註明出處：https://www.cwa.gov.tw/V8/C/information.html 。
- 站和站之間照距離內插。**不是**國科會 TCCIP 的 5 公里網格（https://data.gov.tw/dataset/130309 ）：做的時候執行環境連不到。平地夠用，山坡上的雨量只有阿里山、玉山、日月潭、鞍部、竹子湖撐著，會不準。拿得到網格時換掉 `src/tones.ts` 的表就好，函式不變。
- 離島：澎湖、東吉島、蘭嶼、彭佳嶼、金門有自己的站；綠島、小琉球用附近的站內插；馬祖沒有，回 `null`。

## 港區的亮度
- Sentinel-2 L2A 地表反射率，10 公尺一格，2025～2026 年。要標「Contains modified Copernicus Sentinel data」。目錄 https://earth-search.aws.element84.com/v1 。
- 量哪裡：圖磚裡的 `harbourLand`，加上港池（`harbourBasin`）邊 45 公尺內的地。扣掉房子、綠地、藍色屋頂，和碰到水的格子。
- 怎麼量：每處 3～5 個少雲的日子，每格取中位數；再以 0.001 度（約 100 公尺）見方取中位數，乾淨的格子不到 6 個就不要。共 3,967 塊。
- 只有深淺。窄的堤、小突堤量不到，看旁邊的；量不出是水泥、柏油還是堆了貨。看不到牆。
- 對得上常識：澎湖（雨少）中位數是全台的 1.6 倍，基隆、蘇澳（雨多）是 0.8 倍。隔壁兩塊通常差一成二，隨便兩塊差三成。
- 重做：`python3 tools/tones/harbours.py <圖磚檔>`（約 7 分鐘），檔頭寫了要裝什麼。寫出 `src/tones/harbours.ts`，約 12 KB。
