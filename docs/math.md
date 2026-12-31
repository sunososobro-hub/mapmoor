# Tin 的 `src/lib/math`：複製用得到的，不搬、不共用

決定（mapmoor#2）：Tin 留著自己的 `lib/math`。搬遷單搬到用它的程式時，把用到的函式複製進 `src/math/`，當內部程式，不公開。缺的函式往裡面補，不要另抄一份（`src/terrain/math.ts` 是例外：那幾個小函式不用 `Vec2`）。

依 Tin `7b67eff` 盤點，引用的檔案數（地圖程式／全部）：

| 檔 | 地圖／全部 |
|---|---|
| `Vec2` | 62／86 |
| `MathUtils` | 29／92 |
| `Vec3` | 19／56 |
| `SeededRandom` | 12／16 |
| `AABB3D` | 10／28 |
| `AABB2D` | 4／5 |
| `OMBB` | 3／3 |
| `Mat4`、`Easing` | 0／19、0／3 |

- **不搬**：一半以上的引用在玩法和畫面。搬走等於整個遊戲要等線上版載完才能算向量。
- **不做共用套件**：多一個要發版的 repo，換來的只是一千多行很少變動的程式。
- **不能整包複製**：`Vec3` 引用 `Camera`、`AABB3D` 引用 `Frustum`，那是畫面端的。只拿用到的函式。

規則：
- 公開的函式只收發數字、一般物件和 typed array，不收發 `Vec2` 這類物件。兩邊的類別不是同一個，`instanceof` 會不成立；而且 Worker 傳訊息本來就會丟掉類別。
- 複製進來的函式要附測試，用 Tin 原版的輸出當標準答案；`SeededRandom` 差一點就會讓整張地圖的擺設變樣。
- `OMBB`（和它用的 `ConvexHullGrahamScan`）只有地圖程式在用：搬完後 Tin 那份在 tin-apocalypse#1045 刪掉。
