# 測試規範與指南

本專案使用 **Vitest** 作為測試框架（globals 模式相容 Jest API），搭配 **Supertest** 直接打 Express app 進行 API 黑箱測試。**不 mock 資料庫**，所有測試直接寫入專案的 `database.sqlite`。

---

## 1. 執行測試

```bash
npm test
# 等同於: vitest run
```

- **單次執行**（非 watch 模式）。
- `NODE_ENV` 會被 vitest 自動設為 `test`（影響 `src/database.js` 中的 bcrypt 成本：1 而非 10，大幅加快註冊與登入速度）。

如要 watch 模式：

```bash
npx vitest
```

---

## 2. 測試檔案表

| 檔案 | 範圍 | 主要依賴 / 前置 |
|------|------|----------------|
| `tests/setup.js` | 共用 helper（**非 vitest 配置檔**） | 匯出 `app`, `request`, `getAdminToken`, `registerUser` |
| `tests/auth.test.js` | 註冊、登入、profile | 無 |
| `tests/products.test.js` | 商品列表、分頁、詳情、404 | 依賴 seed 商品已存在 |
| `tests/cart.test.js` | 購物車訪客模式 + 會員模式 | 依賴 seed 商品 |
| `tests/orders.test.js` | 訂單建立、空車失敗、未授權、列表、詳情 | 依賴 seed 商品；註冊新使用者 |
| `tests/adminProducts.test.js` | 後台商品 CRUD、權限拒絕 | `getAdminToken()`（seed admin） |
| `tests/adminOrders.test.js` | 後台訂單列表、狀態篩選、詳情、權限拒絕 | `getAdminToken()`；前置建立一筆訂單 |
| `tests/ecpay.test.js` | 綠界 service（CheckMacValue 官方向量、`isTradePaid`、`buildCheckoutParams`）+ checkout / verify / result 端點（含付款失敗導回、查無訂單導回） | `registerUser()`；查詢綠界以 `vi.spyOn` mock；讀取 `.claude/skills/ecpay/test-vectors/checkmacvalue.json` |

---

## 3. 執行順序與依賴關係

`vitest.config.js` 明確指定了**檔案執行順序**並關閉檔案層級並行：

```js
{
  fileParallelism: false,
  sequence: {
    files: [
      'tests/auth.test.js',
      'tests/products.test.js',
      'tests/cart.test.js',
      'tests/orders.test.js',
      'tests/adminProducts.test.js',
      'tests/adminOrders.test.js',
      'tests/ecpay.test.js',
    ],
  },
  hookTimeout: 10000,
}
```

**為什麼要固定順序與序列化？**

- **共用同一個 `database.sqlite`**：所有測試直接寫入本機 SQLite（不 mock，也不重置）。並行執行會造成 race（例如同時讀寫 cart_items、orders）。
- **某些測試彼此有時序依賴**：例如 `orders.test.js` 的「空車失敗」case 依賴前一個「建立訂單」case 已清空購物車。
- **`adminProducts.test.js` 刪除自己新建的商品**：依賴測試內部順序。

**`hookTimeout: 10000`**：因為 bcrypt 雖然在測試時成本為 1，但仍可能受機器影響；某些 `beforeAll`（如 `getAdminToken()` 需登入）保留充足時間。

### 測試之間的可重入性

- **每次跑測試會累積資料**（重複註冊、購物車、訂單等）。長期下來 `database.sqlite` 會持續增長。
- 必要時可在本機刪除 `database.sqlite*`（`.sqlite`、`.sqlite-shm`、`.sqlite-wal`）重新跑，server 啟動時會自動重建 + seed。
- **CI 環境建議**：每次跑測試前刪除 `database.sqlite*`（這樣 admin seed 與商品 seed 都會重新執行，狀態乾淨）。

---

## 4. 輔助函式說明（`tests/setup.js`）

### `app`

直接 `require('../app')`。**注意**：require 該模組會觸發 `src/database` 的初始化（建表 + seed），因此第一個 require 它的測試會自動有 seed admin + 商品可用。

### `request`

`supertest` 的 default export，使用方式：

```js
const res = await request(app)
  .post('/api/auth/login')
  .send({ email: 'admin@hexschool.com', password: '12345678' });
```

### `getAdminToken()`

```js
async function getAdminToken() {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@hexschool.com', password: '12345678' });
  return res.body.data.token;
}
```

直接用 seed admin 登入並回傳 JWT。**前提**：環境變數沒有覆寫 `ADMIN_EMAIL` / `ADMIN_PASSWORD`，或如有覆寫須同步調整這個函式。

### `registerUser(overrides = {})`

```js
const { token, user } = await registerUser();
// 或自訂：
const { token } = await registerUser({ email: 'foo@bar.com', password: 'secret', name: '小明' });
```

- 預設用 `test-<timestamp>-<random>@example.com` 作為 email（避免衝突）。
- 預設密碼 `password123`、名稱 `'測試使用者'`。
- 回傳 `{ token, user }`。

---

## 5. 撰寫新測試的步驟與範例

### 範例：為新增的 `GET /api/products/search` 端點寫測試

1. **選擇放在哪個檔案**：API 屬於商品相關 → `tests/products.test.js`。
2. **新增 `it()` block**：
   ```js
   it('should search products by keyword', async () => {
     const res = await request(app).get('/api/products?q=玫瑰');

     expect(res.status).toBe(200);
     expect(res.body).toHaveProperty('data');
     expect(res.body).toHaveProperty('error', null);
     expect(res.body.data).toHaveProperty('products');
     expect(Array.isArray(res.body.data.products)).toBe(true);
     // 至少有一筆名稱含 "玫瑰"
     expect(res.body.data.products.some(p => p.name.includes('玫瑰'))).toBe(true);
   });
   ```
3. **執行 `npm test`** 確認通過。

### 撰寫新測試的檢查清單

- [ ] 是否需要新建立資料？若是，放在 `beforeAll`（整個 describe 用一次）或 `beforeEach`（每個 it 用一次）。
- [ ] 是否需要清理資料？目前專案**不清理**（接受測試之間有副作用）。若需要可考慮在 `afterAll` 內呼叫 DB 直接刪除。
- [ ] 是否需要認證？看是否打到要 token 的端點，需要時用 `registerUser()` 或 `getAdminToken()`。
- [ ] 是否需要 `X-Session-Id`？只有 cart 訪客模式需要，用 `'test-session-' + Date.now()` 生成唯一值避免衝突。
- [ ] 對回應的斷言至少包含：`status`、`body.data` / `body.error` / `body.message`。
- [ ] 失敗案例的斷言應檢查 `body.error` **不為 null**（而不只是檢查某個特定字串，避免錯誤訊息變更時測試壞掉）。

### 新增測試檔案

若要新增測試檔案（例如 `tests/search.test.js`）：

1. **檔名遵循** `<feature>.test.js` 慣例。
2. **將檔案加入 `vitest.config.js` 的 `sequence.files` 陣列**（決定順序）。否則 vitest 仍會掃描到它，但**順序未定**，可能踩到依賴問題。
3. 從 `./setup` 匯入需要的 helper：
   ```js
   const { app, request, getAdminToken, registerUser } = require('./setup');
   ```

---

## 6. 常見陷阱

### 6.1 忘記啟動所需的 `JWT_SECRET`

`server.js` 啟動時會檢查 `JWT_SECRET`；但**測試是直接 `require('../app')`**，不會經過 `server.js` 的檢查。所以即使 `.env` 沒設 `JWT_SECRET`，測試仍會跑起來 — 但 `jwt.sign()` 會因 secret 為 `undefined` 而拋錯。**請確保 `.env` 中有 `JWT_SECRET`**（範本中已有）。

### 6.2 並行執行時的 race condition

不要在 `vitest.config.js` 開啟 `fileParallelism: true` 或在測試中使用 `it.concurrent`。共用 SQLite 會出現以下症狀：
- `cart_items` 數量不確定（同一個 session 被多個測試寫入）。
- `orders` 在尚未清空購物車時就被讀取。
- bcrypt 計算花費的時間擾動。

### 6.3 修改 schema 後測試失敗

若你修改了 `src/database.js` 的 `CREATE TABLE`（新增欄位 / 改 constraint），舊的 `database.sqlite` **不會自動 migrate**。請先刪除 SQLite 檔案：

```bash
rm database.sqlite*   # bash
# 或 PowerShell:
Remove-Item database.sqlite*
```

### 6.4 測試打的是「真實」資料庫

- 跑測試會在 `database.sqlite` 內留下測試資料（測試使用者、測試訂單）。
- 若你也在用同一個 SQLite 做開發 demo，跑測試後資料會混在一起。
- 推薦做法：開發時複製一份 `database.sqlite` 為 `database.sqlite.bak`，跑測試前先還原，或為測試環境設專屬 DB 檔案（需修改 `src/database.js` 讓路徑依環境切換）。

### 6.5 supertest 的 `.send()` 與 Content-Type

`supertest` 預設 `Content-Type: application/json` 配 `.send(object)`。若不小心 `.send(string)`，會以 `text/plain` 送出，Express 不會解析 body → handler 拿到 `req.body = {}`，會出現「VALIDATION_ERROR」這類非預期錯誤。

### 6.6 測試卡住或 timeout

- bcrypt 在 `NODE_ENV !== 'test'` 時成本是 10（約幾百 ms）。若你誤設 `NODE_ENV=production` 跑測試，註冊與登入會很慢。**通常由 vitest 自動設為 `test`，請勿手動覆寫。**
- 若新增的 `beforeAll` 內有大量註冊／下單操作，可能超過預設 `hookTimeout`（10000ms）；可在 `vitest.config.js` 調高，或拆解前置步驟。

### 6.7 測試之間 cart_items 殘留

`tests/cart.test.js` 的訪客模式 case 用了一個動態 `sessionId = 'test-session-' + Date.now()`，每次跑都會新建一份購物車（不會清理），但 session id 不同所以不會互相干擾。**會員模式**則用 `registerUser()` 新註冊（email 含 timestamp 與 random，避免衝突）。**這個策略接受資料累積**，請理解這是專案目前的設計取捨。

### 6.8 第三方整合測試不要打真實外網

`tests/ecpay.test.js` 對需要連外的 `ecpay.queryTradeInfo` 一律用 `vi.spyOn(ecpay, 'queryTradeInfo').mockResolvedValueOnce({...})` mock，**不實際呼叫綠界**。原因：

- 測試不應依賴外部服務可用性與網路（CI 可能無外網）。
- 綠界查詢有時效（`TimeStamp` 3 分鐘）與唯一交易編號限制，難以重複。

加解密等純函式（`genCheckMacValue`、`isTradePaid`、`buildCheckoutParams`）則直接測，並以 `.claude/skills/ecpay/test-vectors/checkmacvalue.json` 的官方向量驗證正確性。

> `vi.spyOn(...).mockResolvedValueOnce(...)` 只 mock **一次**呼叫；多次呼叫的測試需各自 mock，或改用 `mockResolvedValue`。

---

## 7. 測試覆蓋範圍

目前測試**只涵蓋 REST API 黑箱測試**，不包含：

- **前端 JS 單元測試**（`public/js/**` 完全未測）。
- **EJS 模板渲染測試**（pageRoutes 完全未測）。
- **middleware 單獨測試**（透過 API 整合測試間接覆蓋）。
- **DB transaction rollback 測試**（仰賴 better-sqlite3 的正確性）。

若要擴大覆蓋，建議方向：
- 為 middleware 寫單元測試（mock req/res/next）。
- 為前端關鍵邏輯（如 `Auth`、`apiFetch`）寫 jsdom 環境的測試。
- 用 supertest 對頁面路由打 200 / 200 內容檢查（確保模板渲染不錯）。
