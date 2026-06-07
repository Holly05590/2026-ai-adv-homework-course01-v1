# 開發規範

本文件描述本專案的撰碼規範、命名規則、新增 API/middleware/DB 欄位的操作步驟、環境變數說明，以及功能開發計畫的歸檔流程。

---

## 1. 命名規則對照表

| 範疇 | 規則 | 範例 |
|------|------|------|
| DB 資料表 | snake_case 複數 | `users`, `cart_items`, `order_items` |
| DB 欄位 | snake_case | `password_hash`, `recipient_email`, `total_amount`, `created_at` |
| DB 主鍵 | `id`（TEXT，UUID v4） | `id TEXT PRIMARY KEY` |
| DB 外鍵 | `<table_singular>_id` | `user_id`, `product_id`, `order_id` |
| DB 時間戳 | `created_at`, `updated_at`（TEXT，`datetime('now')` UTC） | — |
| API 路由路徑 | kebab-case 複數（資源），動詞透過 HTTP method 表達 | `/api/products`, `/api/cart`, `/api/admin/orders` |
| 動作型 API | 巢狀路由 + HTTP method | `PATCH /api/orders/:id/pay` |
| 路徑參數 | camelCase | `:itemId`、`:id` |
| API request body 欄位 | camelCase（**前端友善**） | `productId`, `quantity`, `recipientName`, `recipientEmail`, `recipientAddress` |
| API response 欄位 | **與 DB 欄位同步用 snake_case** | `product_id`, `total_amount`, `created_at` |
| Error code | UPPER_SNAKE_CASE | `VALIDATION_ERROR`, `STOCK_INSUFFICIENT`, `CART_EMPTY` |
| JS 變數／函式 | camelCase | `generateOrderNo`, `cartItems` |
| JS 常數物件 / 物件 namespace | PascalCase（如 `Auth`、`Notification`） | `Auth.getToken()`, `Notification.show()` |
| 檔案名稱 | camelCase + 用途後綴 | `authRoutes.js`, `authMiddleware.js`, `errorHandler.js` |
| 測試檔 | `<feature>.test.js` | `auth.test.js`, `adminProducts.test.js` |
| 前端 page script | kebab-case | `public/js/pages/order-detail.js`, `admin-products.js` |
| EJS layout / partial | kebab-case | `front.ejs`, `admin-header.ejs` |
| localStorage key | snake_case 加 `flower_` 前綴 | `flower_token`, `flower_user`, `flower_session_id` |
| 環境變數 | UPPER_SNAKE_CASE | `JWT_SECRET`, `FRONTEND_URL`, `ADMIN_EMAIL` |

### 注意：request 與 response 欄位風格不一致

- **request body**：camelCase（例如 `productId`, `recipientName`）。
- **response data**：snake_case（例如 `product_id`, `recipient_name`），因為直接展開 DB row。

這是現有的既定風格（見 `cartRoutes.js` POST 與 GET，以及 `orderRoutes.js`）。**新增端點時請延續此慣例**，避免出現一處用 camelCase、另一處 snake_case 造成前端錯亂。

---

## 2. 模組系統說明

- **本專案使用 CommonJS（`require` / `module.exports`）**。除 `vitest.config.js` 之外（vitest 限制以 ESM 撰寫），不要在程式碼中混用 ESM `import`。
- Node 版本未鎖定（package.json 沒有 `engines` 欄位）。建議使用 Node 18+ LTS（`better-sqlite3` 12.x 對 Node 版本有要求，安裝時若失敗請升級 Node）。
- 套件相依由 `npm install` 安裝；`better-sqlite3` 與 `bcrypt` 為**原生 binding**，第一次安裝需要本機編譯（Windows 需要 Visual Studio Build Tools）。

---

## 3. 新增功能的步驟

### 3.1 新增一個 API 端點（以新增「商品搜尋」為例）

1. **規劃**：確認方法與路徑，例如 `GET /api/products/search?q=玫瑰`。
2. **修改 `src/routes/productRoutes.js`**：
   - 在現有 router 中新增 handler。
   - 在 handler 上方加上 `@openapi` JSDoc 註解（含 `summary`、`tags`、`parameters`、`responses`，格式參考既有端點）。
   - 撰寫驗證 → 查詢 → 回應，遵循統一格式 `{ data, error, message }`。
3. **`npm run openapi`** 重新產生 `openapi.json`（如有前端 / 第三方使用此規格）。
4. **新增測試**：在 `tests/products.test.js` 增加 `it('should search products')`。
5. **`npm test` 確認通過**。
6. **更新 `docs/FEATURES.md`**（功能行為描述）與 `docs/CHANGELOG.md`（變更紀錄）。

### 3.2 新增一個 middleware

1. **建立 `src/middleware/<name>Middleware.js`**：
   - 簽名 `function xxxMiddleware(req, res, next)`，回應錯誤時遵循統一格式。
   - `module.exports = xxxMiddleware`。
2. **掛載**：
   - 全域 middleware → 在 `app.js` 用 `app.use(...)`（注意順序：必須在 routes 之前）。
   - 個別 router → 在 router 檔案中 `router.use(xxxMiddleware)` 或在特定 handler 加入：`router.get('/', xxxMiddleware, handler)`。
3. **撰寫測試**（在最接近此 middleware 的 `tests/*.test.js` 增加 case）。
4. **更新 `docs/ARCHITECTURE.md` §6 認證與授權機制**（如為驗證類）或新增段落說明用途。

### 3.3 新增資料表 / 欄位

1. **修改 `src/database.js`**：
   - 新表：加入新的 `CREATE TABLE IF NOT EXISTS`。
   - 新欄位：修改現有 CREATE TABLE；**並用 ALTER TABLE 處理舊資料庫**（或在開發環境刪除 `database.sqlite` 重新 seed）。
2. **更新 `docs/ARCHITECTURE.md` §7 資料庫 Schema**（欄位表）。
3. **若需要 seed 資料**：新增類似 `seedXxx()` 函式並在 `initializeDatabase()` 內呼叫。
4. **撰寫測試**確保 schema 正確運作。

> **沒有 migration 工具**。新增 schema 時請在 PR 描述明確標注「舊環境須刪除 `database.sqlite`」或提供 `ALTER TABLE` 腳本。

### 3.4 新增頁面

1. **建立 EJS 模板**：`views/pages/<name>.ejs`（前台）或 `views/pages/admin/<name>.ejs`（後台）。
   - 用 `<div id="app">` 包住需 Vue 接管的內容。
2. **建立對應 Vue page script**：`public/js/pages/<name>.js`，以 `createApp({...}).mount('#app')` 掛載。
3. **註冊頁面路由**：在 `src/routes/pageRoutes.js` 新增 `router.get('/<path>', ...)`，使用 `renderFront()` 或 `renderAdmin()` helper：
   ```js
   router.get('/<path>', function (req, res) {
     renderFront(res, '<name>', {
       title: '頁面標題',
       pageScript: '<name>'   // 對應 public/js/pages/<name>.js
     });
   });
   ```
4. **若需要從 EJS 傳資料給 Vue**：使用 `data-*` attribute（範例見 `pages/order-detail.ejs` + `pages/order-detail.js` 透過 `el.dataset.orderId`）。

### 3.5 新增前端共用 JS

如為跨頁共用（如 `auth.js`、`api.js`、`notification.js`、`header-init.js`）：

1. 新增 `public/js/<name>.js`。
2. 在 `views/layouts/front.ejs` 與 `views/layouts/admin.ejs` 加入 `<script src="/js/<name>.js"></script>`（注意載入順序：依賴 `Auth` 的需排在 `auth.js` 之後）。

### 3.6 新增第三方整合（service 層）

涉及外部服務（金流、物流、通知等）的邏輯放在 `src/services/<name>.js`，與 route handler 分離（route 只負責 HTTP 層、service 負責整合與運算），便於單元測試與替換。參考 `src/services/ecpay.js`：

1. **建立 `src/services/<name>.js`**：純函式優先，金鑰／端點等由 `process.env` 讀取並提供合理預設；匯出可被測試的小函式（如加密、簽章、查詢）。
2. **route 檔案 `require` 該 service**，handler 內呼叫 service 並把結果轉成統一回應格式 `{ data, error, message }`。
3. **回呼／導回端點**：若外部服務會回呼，注意哪些端點**不需認證**（由外部觸發），並**驗證回呼簽章**（如綠界 CheckMacValue）後才更新資料；不信任外部 / 前端帶回的金額或狀態。
4. **撰寫 service 單元測試**（可用官方 test-vectors 驗證加密邏輯）；對外部網路呼叫於整合測試中以 `vi.spyOn(service, 'fn').mockResolvedValueOnce(...)` mock，避免測試依賴外網。
5. **更新 `docs/ARCHITECTURE.md`**（§2 `src/services/` 清單、§8 第三方整合）與 `docs/FEATURES.md`。

---

## 4. 環境變數表

定義於 `.env`，由 `dotenv` 在 `app.js` 第一行載入。**範本見 `.env.example`**。

| 變數 | 用途 | 必要性 | 預設值 |
|------|------|--------|--------|
| `JWT_SECRET` | JWT 簽章密鑰；由 `authMiddleware` 與 `authRoutes` 使用 | **必填**（未設定時 `server.js` 會 exit(1)） | 無 |
| `PORT` | server listen port | 選填 | `3001`（`server.js`） |
| `FRONTEND_URL` | CORS allowed origin | 選填 | `http://localhost:3001`（`app.js`） |
| `BASE_URL` | 綠界回呼網址（OrderResultURL / ReturnURL / ClientBackURL）的 base，由 `ecpayRoutes` 使用 | 選填 | `http://localhost:3001`（`ecpayRoutes.js`） |
| `ADMIN_EMAIL` | seed admin 帳號的 email | 選填 | `admin@hexschool.com`（`src/database.js`） |
| `ADMIN_PASSWORD` | seed admin 帳號的明文密碼 | 選填 | `12345678` |
| `NODE_ENV` | 環境標記；目前**僅影響 bcrypt 成本**（測試時=1，否則=10） | 選填 | 由 vitest 自動設為 `test` |
| `ECPAY_MERCHANT_ID` | 綠界商店代號（`src/services/ecpay.js`） | 選填 | `3002607`（測試帳號） |
| `ECPAY_HASH_KEY` | 綠界 HashKey | 選填 | `pwFHCqoQZGmho4w6`（測試帳號） |
| `ECPAY_HASH_IV` | 綠界 HashIV | 選填 | `EkRm7iFT261dpevs`（測試帳號） |
| `ECPAY_ENV` | 綠界環境（`staging` / `production`，決定端點主機） | 選填 | `staging` |
| `ECPAY_CHOOSE_PAYMENT` | 付款方式（`ALL` 顯示全部 / `Credit` 僅信用卡 …） | 選填 | `ALL` |

### 設定方式

```bash
cp .env.example .env
# 用編輯器修改：
# - JWT_SECRET 改成任意長度 32 字元以上的隨機字串（不可使用範例值上 production）
# - ADMIN_PASSWORD 上 production 前務必改強密碼
```

> **`.env.example` 中的 ECPay 範例值是測試商店資訊**，不可用於正式環境。

---

## 5. 統一回應格式

**所有新增的 `/api/*` 端點皆必須遵循**：

```js
// 成功
res.status(200).json({ data: <obj or array>, error: null, message: '成功' });
res.status(201).json({ data: <obj>, error: null, message: '建立成功' });

// 失敗
res.status(400).json({ data: null, error: 'VALIDATION_ERROR', message: '...' });
res.status(404).json({ data: null, error: 'NOT_FOUND', message: '...' });
```

完整 error code 列表見 `docs/ARCHITECTURE.md` §5。

---

## 6. JSDoc 格式說明（OpenAPI 註解）

每個 API handler **上方**都應有 `@openapi` JSDoc 註解，由 `swagger-jsdoc` 在 `npm run openapi` 時掃描產生 `openapi.json`。

### 範例

```js
/**
 * @openapi
 * /api/products:
 *   get:
 *     summary: 取得商品列表
 *     tags: [Products]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: 成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 */
router.get('/', (req, res) => { /* ... */ });
```

### 注意

- `tags` 用於在 Swagger UI 分組，建議命名：`Auth`、`Products`、`Cart`、`Orders`、`Payments`、`Admin Products`、`Admin Orders`。
- 需要認證的端點要加 `security: [{ bearerAuth: [] }]`（cart 額外加 `{ sessionId: [] }`）。
- swagger config 已在 `swagger-config.js` 中定義 `securitySchemes.bearerAuth` (HTTP Bearer JWT) 與 `securitySchemes.sessionId` (apiKey, X-Session-Id)，可直接引用。
- **`swagger-jsdoc` 不會驗證註解正確性**；如要驗證，可開啟 Swagger UI 或將 `openapi.json` 餵給 OpenAPI validator。

---

## 7. Git 規範

- `.gitignore` 已忽略 `node_modules/`、`*.sqlite*`、`.env*`（除 `.env.example`）、`public/css/output.css`、`.claude/*.local.json`。
- **不要** commit `database.sqlite`（會包含本機資料）、`.env`、`output.css`。
- Commit message 風格建議用簡短英文／中文敘述，例如：
  - `feat: add product search endpoint`
  - `fix: cart total calculation off by one`
  - `docs: update FEATURES with admin order filters`

---

## 8. 計畫歸檔流程

針對需要設計階段的功能（新增 API、新增頁面、跨模組變更），開發前先在 `docs/plans/` 撰寫計畫文件，完成後移至 `docs/plans/archive/`。

### 步驟

1. **計畫檔案命名格式**：`YYYY-MM-DD-<feature-name>.md`
   - 範例：`2026-06-07-product-search.md`、`2026-06-15-ecpay-integration.md`
   - 日期 = 開始撰寫計畫的日期；feature-name 使用 kebab-case。

2. **計畫文件結構**（建議 3 段）：

   ```markdown
   # <Feature Name>

   ## User Story
   作為 <角色>，我希望 <能力>，以便 <目的>。
   - 範例：作為消費者，我希望能搜尋商品，以便快速找到想要的花束。

   ## Spec
   - 端點 / 頁面變更清單
   - 請求 / 回應格式
   - 業務邏輯與邊界條件
   - DB schema 變更（若有）
   - 認證 / 授權需求

   ## Tasks
   - [ ] Task 1: ...
   - [ ] Task 2: ...
   - [ ] Task 3: 撰寫測試
   - [ ] Task 4: 更新 docs/FEATURES.md
   - [ ] Task 5: 更新 docs/CHANGELOG.md
   ```

3. **功能完成後**：
   - 將計畫檔案 **移動**（不是複製）到 `docs/plans/archive/`：
     ```bash
     mv docs/plans/2026-06-07-product-search.md docs/plans/archive/
     ```
   - 在計畫檔案頂端加上完成日期備註（選用），例如：
     ```markdown
     > Completed: 2026-06-12
     ```

4. **同步更新文件**：
   - **`docs/FEATURES.md`**：將新功能加入清單，標註狀態為 `✅ 已完成`，並補上行為描述、查詢參數、業務邏輯、錯誤碼。
   - **`docs/CHANGELOG.md`**：在 `## [Unreleased]` 區段加一行（`### Added` / `### Changed` / `### Fixed`），下次發版時連同其他變更整合為一個版本號。

### 哪些情境**不需要**寫計畫

- 純 bug 修復（小規模）。
- 文件改寫、註解、命名重構。
- 樣式微調、文案調整。

### 哪些情境**強烈建議**寫計畫

- 新增 API 端點或路由群（需考慮認證、回應格式、錯誤碼）。
- 修改 DB schema（無 migration 工具，需在 PR 中提醒舊環境處理）。
- 跨多個 module 的功能（如：金流串接、訂單退款流程、訪客購物車合併）。
- 任何需要與前端 / 第三方協調介面的變更。
