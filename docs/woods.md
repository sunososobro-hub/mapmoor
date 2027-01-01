# 補的樹林（#121）

有些山 OpenStreetMap 沒標樹林，遊戲裡整片變草坡。切圖時用公開的地表分類補上，放在獨立的 `woodFill` 層。

- **資料**：ESA WorldCover 2021 v200，10 公尺一格，只用「樹木覆蓋」（10）這一類。CC BY 4.0，可商用。
- **一定要標的文字**（用到這一層的遊戲都要，官方指定）：`© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium`。CC BY 也要求註明改過。
- **只補全台圖磚**。富士山和自製島沒有這一層。

## 規則（`tools/map/woods.py`）

1. **圖上有標的照圖。** 有標地表用途的範圍都扣掉：農田、果園、墓地、草地、灌木、公園、學校、停車場、水面、住宅區等。只說「歸誰管」或「什麼地形」的不算有標：自然保護區、國家公園界線、軍事用地、山谷、山脊（`SAYS_NOTHING`）。
2. **窄山路不留草帶。** 路和左右各一格，分類不是樹的話當成「不知道」，照兩側決定。路面、溪、房子要退多遠由 `getForestRoom` 管，跟圖上的樹林一樣。
3. **邊緣不是方格。** 先模糊（約 1.4 格）再取一半的等值線，簡化到 1.5 公尺。碰到圖上的樹林就貼齊，中間不留縫。
4. **碎的不補。** 單獨一塊至少 0.3 公頃，接著圖上樹林的至少 400 m²，窄於 8 公尺的條狀不補；林中空地小於 0.1 公頃的填掉，但圖上有標東西的留著。
5. **接縫**切在圖磚邊界（第 12 級），兩邊各多讀 24 格，所以對得上。

規則測試：`python3 tools/map/woods_test.py`，`npm test` 也會跑。每次切圖的紀錄會印抽樣報告（`woods_report.py`）：人畫的地分類說是什麼、21 個地方各補了多少。

## 遊戲怎麼用

```js
createVectorTileReader(fetchTile, {filledWoods: true})
```

- 讀出來是 `type: 'forest'`，多一個 `isFilled: true`。`getFeaturesOfTypes` 問 `forest` 也會一起給。
- **不給這個選項，就跟沒有這一層一樣**；舊遊戲不認得 `woodFill`，也會略過。所以換圖磚不會動到沒打開的遊戲。
- **關掉**：拿掉選項就好，不用重切。**退回**：照 `map-tools.md` 換回前一份指標。
