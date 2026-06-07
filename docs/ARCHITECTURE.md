# 架構文件

本文件描述系統如何啟動、模組之間如何協作、API 全貌、認證與授權如何運作，以及資料庫的完整 schema。**目標讀者：需要新增功能、整合第三方、或處理跨模組變更的開發者。**

---

## 1. 整體架構

這是一個**單體（monolith）Express 應用**，同時提供：

1. **REST API**（`/api/*`）— JSON 格式，作為前端 / 第三方串接的後端。
2. **伺服器端渲染頁面**（EJS）— `/`、`/cart`、`/admin/*` 等。
3. **靜態資源服務**（`public/`）— CSS、前端 JS、字體（CDN）。

前端為**漸進式增強**架構：EJS 先輸出 HTML 骨架，頁面載入後由對應的 Vue 3 app（在 `public/js/pages/<page>.js`）以 `createApp().mount('#app')` 取代根節點，再呼叫 `/api/*` 取得資料。

```
┌────────────────────────────────────────────────────────────────┐
│  Browser                                                       │
│  ├── HTML (從 EJS 渲染)                                         │
│  └── Vue 3 app (per page) → fetch /api/* ──────┐               │
└──────────────────────────────────────────────────│─────────────┘
                                                   │
                                  ┌────────────────▼────────────┐
                                  │  Express (app.js)           │
                                  │  ├── sessionMiddleware      │
                                  │  ├── cors / json / static   │
                                  │  ├── /api/auth/*            │
                                  │  ├── /api/products/*        │
                                  │  ├── /api/cart/*            │
                                  │  ├── /api/orders/*          │
                                  │  ├── /api/admin/products/*  │
                                  │  ├── /api/admin/orders/*    │
                                  │  ├── / (頁面路由)            │
                                  │  ├── 404 handler            │
                                  │  └── errorHandler           │
                                  └────────────────┬────────────┘
                                                   │
                                  ┌────────────────▼────────────┐
                                  │  better-sqlite3 (同步)       │
                                  │  database.sqlite + WAL      │
                                  └─────────────────────────────┘
```

---

## 2. 目錄結構（含每個檔案用途）

### 專案根

| 路徑 | 用途 |
|------|------|
| `app.js` | Express app 組裝：view engine、CORS、middleware、路由掛載、404、errorHandler。**僅匯出 app，不 listen**（給 supertest 也能直接 require）。 |
| `server.js` | 啟動入口：檢查 `JWT_SECRET` 是否存在（否則 `process.exit(1)`）；只在 `require.main === module` 時 listen（避免被 require 時意外啟動）。 |
| `generate-openapi.js` | CLI 腳本：執行 `swaggerJsdoc(options)` → 寫入 `openapi.json`（由 `npm run openapi` 觸發）。 |
| `swagger-config.js` | swagger-jsdoc 設定：定義 `info`、`servers`、`securitySchemes`（bearerAuth + sessionId），掃描範圍為 `./src/routes/*.js`。 |
| `vitest.config.js` | 測試設定：`globals: true`、`fileParallelism: false`、固定 `sequence.files` 順序、`hookTimeout: 10000`。 |
| `package.json` | scripts、dependencies。 |
| `.env.example` | 環境變數範本（含 JWT、Server URL、Admin seed、ECPay 預留欄位）。 |
| `.env` | 實際環境變數（git ignored）。 |
| `database.sqlite` | SQLite 資料庫檔案（首次啟動自動建立，git ignored）。 |
| `.gitignore` | 忽略 node_modules、`*.sqlite*`、`.env*`、`public/css/output.css` 等。 |

### `src/`（後端商業邏輯）

| 路徑 | 用途 |
|------|------|
| `src/database.js` | better-sqlite3 連線、`CREATE TABLE IF NOT EXISTS`（users、products、cart_items、orders、order_items）、PRAGMA（WAL + foreign_keys）、seed admin user 與 8 筆商品。模組載入時即執行 `initializeDatabase()`，匯出 `db` instance。 |
| `src/middleware/sessionMiddleware.js` | 讀取 request header `x-session-id`，若存在則寫入 `req.sessionId`。**全域掛載**（所有請求都會經過）。 |
| `src/middleware/authMiddleware.js` | 驗證 `Authorization: Bearer <JWT>`：使用 HS256 驗章、查 DB 確認使用者仍存在；成功則寫入 `req.user = { userId, email, role }`。失敗回 401。 |
| `src/middleware/adminMiddleware.js` | 必須在 `authMiddleware` 之後使用：檢查 `req.user.role === 'admin'`，否則回 403。 |
| `src/middleware/errorHandler.js` | Express 4 風格的 4 參數錯誤處理器：依 `err.status` / `statusCode` 回應，500 一律回 `'伺服器內部錯誤'`，其他狀態碼用 `SAFE_MESSAGES` 對照表（避免洩漏內部錯誤訊息）；若 `err.isOperational === true` 才使用 `err.message`。 |
| `src/routes/authRoutes.js` | `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/profile`（profile 需 auth）。 |
| `src/routes/productRoutes.js` | `GET /api/products`（分頁）、`GET /api/products/:id`。完全公開。 |
| `src/routes/cartRoutes.js` | 購物車 CRUD。**內含本檔自有的 `dualAuth` middleware（JWT 優先，否則 session）與 `getOwnerCondition` helper**。 |
| `src/routes/orderRoutes.js` | 訂單 CRUD。**整支 router 套用 `authMiddleware`**（`router.use(authMiddleware)`）。包含 `POST /`、`GET /`、`GET /:id`、`PATCH /:id/pay`，以及 `generateOrderNo()` helper。 |
| `src/routes/adminProductRoutes.js` | 後台商品 CRUD。**整支 router 套用 `authMiddleware + adminMiddleware`**。 |
| `src/routes/adminOrderRoutes.js` | 後台訂單列表／詳情。同樣套用 admin middleware。 |
| `src/routes/pageRoutes.js` | EJS 頁面渲染。內含 `renderFront()` 與 `renderAdmin()` 兩個 helper（採用「先 render page 取得 body → 再 render layout 包進去」的二段式渲染）。 |

### `views/`（EJS 模板）

| 路徑 | 用途 |
|------|------|
| `views/layouts/front.ejs` | 前台頁面 layout：head + header + main（注入 body）+ footer + notification + 共用 JS（Vue CDN、auth.js、api.js、notification.js、header-init.js）+ 動態 `pageScript`。 |
| `views/layouts/admin.ejs` | 後台頁面 layout：head + admin-header + sidebar + main + footer + notification + 內聯 `Auth.requireAdmin()` 守門 + 動態 `pageScript`。 |
| `views/pages/index.ejs` | 首頁（商品列表 + 分頁 + 加入購物車）。 |
| `views/pages/product-detail.ejs` | 商品詳情（以 `data-product-id` 傳遞 id 給 Vue app）。 |
| `views/pages/cart.ejs` | 購物車（數量調整、移除、結帳按鈕）。 |
| `views/pages/checkout.ejs` | 結帳表單（收件人資訊）。 |
| `views/pages/login.ejs` | 登入 / 註冊兩 tab。 |
| `views/pages/orders.ejs` | 我的訂單列表。 |
| `views/pages/order-detail.ejs` | 訂單詳情 + 模擬付款按鈕（success / fail）。 |
| `views/pages/404.ejs` | 404 頁面。 |
| `views/pages/admin/products.ejs` | 後台商品管理（含新增 / 編輯 modal、刪除確認）。 |
| `views/pages/admin/orders.ejs` | 後台訂單管理（狀態篩選、詳情 modal）。 |
| `views/partials/head.ejs` | `<head>`：viewport、Google Fonts、Tailwind CSS link。 |
| `views/partials/header.ejs` | 前台 header（含 cart-badge、auth-nav 由 JS 注入）。 |
| `views/partials/footer.ejs` | 共用 footer。 |
| `views/partials/notification.ejs` | toast 容器（`#notification-toast`），由 `notification.js` 控制顯示。 |
| `views/partials/admin-header.ejs` | 後台 header（顯示 `#admin-username`）。 |
| `views/partials/admin-sidebar.ejs` | 後台側邊欄（商品管理 / 訂單管理連結）。 |

### `public/`（前端靜態資源）

| 路徑 | 用途 |
|------|------|
| `public/css/input.css` | Tailwind CSS 入口（含 `@import "tailwindcss";` 與自訂顏色變數）。 |
| `public/css/output.css` | Tailwind CLI 編譯產出（git ignored）。 |
| `public/stylesheets/style.css` | 預留的傳統 CSS（目前未引用）。 |
| `public/js/api.js` | `apiFetch(url, options)`：自動加入 `Content-Type: application/json` + `Auth.getAuthHeaders()`；遇 401 自動清 localStorage 並轉址 `/login`；非 2xx 拋 `{ status, data }`。 |
| `public/js/auth.js` | `Auth` 物件：管理 localStorage 中的 `flower_token` / `flower_user` / `flower_session_id`（後者用 `crypto.randomUUID()` 生成）。提供 `getAuthHeaders()` 同時送出 Bearer token 與 X-Session-Id。 |
| `public/js/notification.js` | `Notification.show(message, type)`：操作 `#notification-toast`，3 秒後淡出。 |
| `public/js/header-init.js` | DOMContentLoaded 後：根據登入狀態渲染 `#auth-nav`（admin 顯示「後台管理」連結）、顯示／隱藏 `#orders-link`、抓取購物車數量更新 `#cart-badge`。 |
| `public/js/pages/index.js` | 首頁 Vue app：商品分頁列表、加入購物車。 |
| `public/js/pages/product-detail.js` | 商品詳情 Vue app。 |
| `public/js/pages/cart.js` | 購物車 Vue app：數量增減、移除、總計（computed）、結帳轉址（未登入則導去登入頁帶 redirect）。 |
| `public/js/pages/checkout.js` | 結帳 Vue app：表單驗證、`POST /api/orders`、成功後轉址至 `/orders/:id`。 |
| `public/js/pages/login.js` | 登入／註冊 Vue app：tab 切換、validate、`Auth.login()`、依 redirect query 轉址。 |
| `public/js/pages/orders.js` | 我的訂單列表 Vue app。 |
| `public/js/pages/order-detail.js` | 訂單詳情 Vue app：含 `simulatePay(action)` 呼叫 `PATCH /api/orders/:id/pay`。 |
| `public/js/pages/admin-products.js` | 後台商品 CRUD Vue app：modal 新增 / 編輯 / 刪除確認。 |
| `public/js/pages/admin-orders.js` | 後台訂單列表 Vue app：狀態篩選（`watch(statusFilter)` 觸發重新查詢）、詳情 modal。 |

### `tests/`

| 路徑 | 用途 |
|------|------|
| `tests/setup.js` | 共用工具：匯出 `app`、`request`（supertest）、`getAdminToken()`（用 seed admin 登入取 token）、`registerUser({email, password, name})`（註冊新使用者並回 `{ token, user }`）。 |
| `tests/auth.test.js` | 註冊／登入／profile 測試。 |
| `tests/products.test.js` | 商品列表／分頁／詳情／404 測試。 |
| `tests/cart.test.js` | 購物車訪客模式（X-Session-Id）+ 會員模式測試。 |
| `tests/orders.test.js` | 訂單建立／空車失敗／未登入失敗／列表／詳情測試。 |
| `tests/adminProducts.test.js` | 後台商品 CRUD + 一般使用者拒絕測試。 |
| `tests/adminOrders.test.js` | 後台訂單列表／狀態篩選／詳情／一般使用者拒絕測試。 |

---

## 3. 啟動流程

執行 `npm start` 或 `node server.js` 時：

1. **`server.js` 載入**
   - `require('./app')` → 觸發 app.js 的整個初始化鏈。
2. **`app.js` 載入**（按順序）：
   - `dotenv.config()` 載入 `.env`。
   - 匯入 express、cors、`sessionMiddleware`、`errorHandler`。
   - **`require('./src/database')`** ← 同步建立資料表、執行 seed（admin user + 商品）。**這是同步阻塞操作**，server 不會在 DB 準備好前開始 listen。
   - 建立 `app`，設定 view engine = `ejs`、views path、static 路徑。
   - 掛載全域 middleware：`cors`（origin = `FRONTEND_URL` 或 `http://localhost:3001`）、`express.json()`、`express.urlencoded()`、`sessionMiddleware`。
   - 掛載 API 路由（順序見 app.js 第 30-35 行）。
   - 掛載頁面路由 `app.use('/', pageRoutes)`。
   - 404 handler：路徑以 `/api` 開頭回 JSON、其他渲染 `pages/404`。
   - errorHandler（4 參數）放最後。
3. **`server.js` 檢查 `JWT_SECRET`** → 若不存在直接 exit(1)。
4. **`app.listen(PORT)`** → PORT 預設 3001。

> **注意**：`require('./app')` 即會建立資料表與 seed，這對測試有意義 — `tests/setup.js` 只是 `require('../app')` 即可使用完整功能（不需要額外初始化）。

---

## 4. API 路由總覽

> **完整請求／回應欄位、業務邏輯、錯誤情境請見 [`FEATURES.md`](./FEATURES.md)。本表只列出路徑、方法、檔案位置、認證需求、用途。**

### `/api/auth` — 認證（`src/routes/authRoutes.js`）

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| POST | `/api/auth/register` | 無 | 註冊新帳號（驗證 email 格式、密碼 ≥ 6 字、email 唯一） |
| POST | `/api/auth/login` | 無 | 登入，回傳 JWT token + user |
| GET | `/api/auth/profile` | Bearer | 取得自己的個人資料 |

### `/api/products` — 商品（`src/routes/productRoutes.js`）

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| GET | `/api/products` | 無 | 商品列表（分頁；`page` ≥ 1，`limit` 範圍 1–100，預設 10） |
| GET | `/api/products/:id` | 無 | 商品詳情 |

### `/api/cart` — 購物車（`src/routes/cartRoutes.js`）

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| GET | `/api/cart` | **dualAuth** | 查看購物車（含 product 資訊 + 總計） |
| POST | `/api/cart` | **dualAuth** | 加入商品（若已存在則累加數量） |
| PATCH | `/api/cart/:itemId` | **dualAuth** | 修改數量（必須為正整數，不可超過庫存） |
| DELETE | `/api/cart/:itemId` | **dualAuth** | 移除購物車項目 |

**dualAuth 行為**：見下方「§5 認證與授權機制」。

### `/api/orders` — 訂單（`src/routes/orderRoutes.js`）

> 整支 router 套用 `authMiddleware`（`router.use(authMiddleware)`，第 8 行）。

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| POST | `/api/orders` | Bearer | 從購物車建立訂單（**transaction**：新增 order、新增 order_items、扣庫存、清空購物車） |
| GET | `/api/orders` | Bearer | 自己的訂單列表（依建立時間倒序） |
| GET | `/api/orders/:id` | Bearer | 訂單詳情（含 items；只能看自己的訂單） |
| PATCH | `/api/orders/:id/pay` | Bearer | 模擬付款：`{action: "success" \| "fail"}` → `paid` / `failed` |

### `/api/admin/products` — 後台商品（`src/routes/adminProductRoutes.js`）

> 整支 router 套用 `authMiddleware, adminMiddleware`（第 10 行）。

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| GET | `/api/admin/products` | Bearer + admin | 商品列表（分頁，無篩選） |
| POST | `/api/admin/products` | Bearer + admin | 新增商品（`name`、`price>0`、`stock≥0` 必填） |
| PUT | `/api/admin/products/:id` | Bearer + admin | 更新商品（**部分更新**：未傳的欄位保留原值，並會同步更新 `updated_at`） |
| DELETE | `/api/admin/products/:id` | Bearer + admin | 刪除商品（**若存在 status='pending' 的 order_items 則回 409**） |

### `/api/admin/orders` — 後台訂單（`src/routes/adminOrderRoutes.js`）

| Method | Path | 認證 | 用途 |
|--------|------|------|------|
| GET | `/api/admin/orders` | Bearer + admin | 訂單列表（分頁 + 可選 `status` 篩選：`pending`/`paid`/`failed`） |
| GET | `/api/admin/orders/:id` | Bearer + admin | 訂單詳情（含 items 與 user.{name,email}；可看任何使用者的訂單） |

### 頁面路由（`src/routes/pageRoutes.js`）

| Method | Path | 渲染 |
|--------|------|------|
| GET | `/` | `pages/index`（layout: front） |
| GET | `/products/:id` | `pages/product-detail`（傳 `productId`） |
| GET | `/cart` | `pages/cart` |
| GET | `/checkout` | `pages/checkout` |
| GET | `/login` | `pages/login` |
| GET | `/orders` | `pages/orders` |
| GET | `/orders/:id` | `pages/order-detail`（傳 `orderId`、`paymentResult = req.query.payment`） |
| GET | `/admin/products` | `pages/admin/products`（layout: admin） |
| GET | `/admin/orders` | `pages/admin/orders` |

頁面路由**完全不檢查登入狀態**；前台所有頁面皆會渲染，需要登入的頁面由前端 `Auth.requireAuth()` / `Auth.requireAdmin()` 在掛載 Vue app 時驗證並轉址。

---

## 5. 統一回應格式

**所有 `/api/*` 端點**（包含成功與失敗）皆使用以下三鍵物件：

```json
{
  "data":    <object | array | null>,
  "error":   <string | null>,
  "message": <string>
}
```

### 成功範例

```json
{
  "data": { "id": "abc-123", "name": "粉色玫瑰花束", "price": 1680 },
  "error": null,
  "message": "成功"
}
```

### 失敗範例

```json
{
  "data": null,
  "error": "VALIDATION_ERROR",
  "message": "email、password、name 為必填欄位"
}
```

### 常用 error 代碼

| Error code | HTTP | 觸發情境 |
|------------|------|----------|
| `VALIDATION_ERROR` | 400 | 必填欄位缺失、格式錯誤、型別錯誤 |
| `UNAUTHORIZED` | 401 | 未提供 token / token 過期或無效 / 使用者不存在 |
| `FORBIDDEN` | 403 | 非 admin 嘗試存取後台 API |
| `NOT_FOUND` | 404 | 商品 / 訂單 / 購物車項目 / 使用者不存在；或非 `/api` 路徑的 404 |
| `CONFLICT` | 409 | Email 已被註冊；刪除商品時尚有 pending 訂單 |
| `STOCK_INSUFFICIENT` | 400 | 加入購物車 / 修改數量 / 建立訂單時庫存不足 |
| `CART_EMPTY` | 400 | 建立訂單時購物車為空 |
| `INVALID_STATUS` | 400 | 對非 `pending` 狀態的訂單進行付款 |
| `INTERNAL_ERROR` | 500 | 未處理的例外（透過 `errorHandler`） |

### 分頁回應格式

`/api/products`、`/api/admin/products`、`/api/admin/orders` 採用：

```json
{
  "data": {
    "products": [...] /* 或 orders */,
    "pagination": { "total": 100, "page": 1, "limit": 10, "totalPages": 10 }
  },
  "error": null,
  "message": "成功"
}
```

`page` clamped 為 `Math.max(1, parseInt(...) || 1)`；`limit` clamped 為 `Math.max(1, Math.min(100, parseInt(...) || 10))`。

---

## 6. 認證與授權機制

### JWT（會員身份）

- **演算法**：HS256（明確指定 `algorithms: ['HS256']`，避免演算法混淆攻擊）。
- **Secret**：`process.env.JWT_SECRET`（**啟動時必填**，否則 server 退出）。
- **有效期**：`7d`（七天）。
- **Payload**：`{ userId, email, role }`。
- **簽發時機**：`POST /api/auth/register`（註冊後立即簽發）、`POST /api/auth/login`。
- **客戶端儲存**：localStorage `flower_token`（key 定義於 `public/js/auth.js`）。
- **傳遞方式**：`Authorization: Bearer <token>`。

### `authMiddleware`（`src/middleware/authMiddleware.js`）

行為：
1. 檢查 `Authorization` header 是否存在且以 `Bearer ` 開頭，否則回 401 `'請先登入'`。
2. `jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })`，失敗回 401 `'Token 無效或已過期'`。
3. **查 DB 確認 userId 仍存在**（防止帳號被刪除後 token 仍可用），否則回 401 `'使用者不存在，請重新登入'`。
4. 寫入 `req.user = { userId, email, role }`，next()。

掛載方式：
- `orderRoutes.js`：`router.use(authMiddleware)` ← 整支 router。
- `adminProductRoutes.js` / `adminOrderRoutes.js`：`router.use(authMiddleware, adminMiddleware)`。
- `authRoutes.js`：僅 `GET /profile` 個別掛載。

### `adminMiddleware`（`src/middleware/adminMiddleware.js`）

必須**在 `authMiddleware` 之後**使用。檢查 `req.user.role === 'admin'`，否則回 403 `'權限不足'`。

### `sessionMiddleware`（全域，`src/middleware/sessionMiddleware.js`）

讀取 request header `x-session-id`（注意 express 會把 header 名稱轉為小寫），若存在則寫入 `req.sessionId`。**這個 middleware 不會拒絕請求**，只是把 sessionId 透傳給下游。

### `dualAuth`（**cartRoutes 內部**，`src/routes/cartRoutes.js`）

**這是購物車獨有的非標準認證模式**，定義於 `src/routes/cartRoutes.js` 第 9-46 行：

```
1. 若 Authorization header 存在且為 Bearer：
   - 驗 JWT → 查 DB 確認 user 存在
   - 成功：req.user 設定後 next()
   - 失敗：401 immediately（不 fallback 到 session）
2. 否則若 req.sessionId 存在：next()
3. 否則：401 '請提供有效的登入 Token 或 X-Session-Id'
```

**重要邏輯**：當 Authorization header 提供但 token 無效時，**不會 fallback 到 session**，會直接回 401。這是為了避免「使用者登入後 token 過期但又透過 session 操作」造成的混淆。

### `getOwnerCondition(req)`（cartRoutes 內部）

依 `req.user` 是否存在，決定 cart_items 查詢條件用 `user_id` 或 `session_id`：

```js
return req.user
  ? { field: 'user_id',    value: req.user.userId }
  : { field: 'session_id', value: req.sessionId };
```

> **未實作的功能**：登入後**不會自動把訪客購物車 (session) 合併到使用者購物車 (user_id)**。若有此需求須另行實作 migration 邏輯。

---

## 7. 資料庫 Schema

SQLite 資料庫（檔案：`database.sqlite`），啟用 WAL 模式與 foreign keys。Schema 定義在 `src/database.js` 第 13-69 行。

### `users`

| 欄位 | 型別 | 約束 | 說明 |
|------|------|------|------|
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `email` | TEXT | UNIQUE NOT NULL | 登入帳號 |
| `password_hash` | TEXT | NOT NULL | bcrypt hash（成本 10；測試環境 1） |
| `name` | TEXT | NOT NULL | 顯示名稱 |
| `role` | TEXT | NOT NULL DEFAULT `'user'` CHECK IN (`'user'`, `'admin'`) | 角色 |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` | 建立時間（UTC） |

### `products`

| 欄位 | 型別 | 約束 | 說明 |
|------|------|------|------|
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `name` | TEXT | NOT NULL | 商品名稱 |
| `description` | TEXT |  | 商品描述（可為 NULL） |
| `price` | INTEGER | NOT NULL CHECK `price > 0` | 單價（整數，無小數） |
| `stock` | INTEGER | NOT NULL DEFAULT 0 CHECK `stock >= 0` | 庫存 |
| `image_url` | TEXT |  | 商品圖網址（可為 NULL） |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` | 建立時間 |
| `updated_at` | TEXT | NOT NULL DEFAULT `datetime('now')` | 更新時間（PUT 時手動更新） |

### `cart_items`

| 欄位 | 型別 | 約束 | 說明 |
|------|------|------|------|
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `session_id` | TEXT |  | 訪客模式 owner（user_id 與 session_id 二擇一） |
| `user_id` | TEXT | FK → `users.id` | 會員模式 owner |
| `product_id` | TEXT | NOT NULL, FK → `products.id` |  |
| `quantity` | INTEGER | NOT NULL DEFAULT 1 CHECK `quantity > 0` |  |

> **設計注意**：`user_id` 與 `session_id` 同時為 nullable，且不存在 unique constraint；正確性依賴 application logic（透過 `getOwnerCondition` 確保查詢條件不混淆）。

### `orders`

| 欄位 | 型別 | 約束 | 說明 |
|------|------|------|------|
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `order_no` | TEXT | UNIQUE NOT NULL | 對外顯示的訂單編號，格式 `ORD-YYYYMMDD-XXXXX`（XXXXX = UUID v4 前 5 字 toUpperCase） |
| `user_id` | TEXT | NOT NULL, FK → `users.id` | 下單會員 |
| `recipient_name` | TEXT | NOT NULL | 收件人姓名 |
| `recipient_email` | TEXT | NOT NULL | 收件人 Email |
| `recipient_address` | TEXT | NOT NULL | 收件地址 |
| `total_amount` | INTEGER | NOT NULL | 訂單總額（建立當下計算固定） |
| `status` | TEXT | NOT NULL DEFAULT `'pending'` CHECK IN (`'pending'`, `'paid'`, `'failed'`) | 付款狀態 |
| `created_at` | TEXT | NOT NULL DEFAULT `datetime('now')` |  |

### `order_items`

| 欄位 | 型別 | 約束 | 說明 |
|------|------|------|------|
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `order_id` | TEXT | NOT NULL, FK → `orders.id` |  |
| `product_id` | TEXT | NOT NULL | **不設 FK** — 即使商品被刪也保留訂單明細 |
| `product_name` | TEXT | NOT NULL | **下單當下快照**，後續商品改名不影響 |
| `product_price` | INTEGER | NOT NULL | **下單當下快照** |
| `quantity` | INTEGER | NOT NULL |  |

### Seed 資料（`src/database.js` 第 76-164 行）

- **Admin 使用者**：若不存在則新增 email = `process.env.ADMIN_EMAIL || 'admin@hexschool.com'`、密碼 = `process.env.ADMIN_PASSWORD || '12345678'`。
- **8 筆商品**（粉色玫瑰花束、白色百合花禮盒、繽紛向日葵花束、紫色鬱金香盆栽、乾燥花藝術花圈、迷你多肉組合盆、經典紅玫瑰花束、季節鮮花訂閱）。**只在 products 表為空時才插入**。

### Schema migration 策略

目前**沒有 migration 工具**。Schema 變更：

- 新增欄位 / 表：直接修改 `src/database.js` 的 `CREATE TABLE IF NOT EXISTS`（會在新環境生效，舊環境需手動 `ALTER TABLE` 或刪掉 `database.sqlite` 重新 seed）。
- 不可逆變更（rename column 等）：建議寫 migration script 並更新 schema；舊環境刪 `database.sqlite` 重啟即可重建。

---

## 8. 金流／第三方整合

`.env.example` 預留了 ECPay（綠界）相關環境變數：

```
ECPAY_MERCHANT_ID=3002607
ECPAY_HASH_KEY=pwFHCqoQZGmho4w6
ECPAY_HASH_IV=EkRm7iFT261dpevs
ECPAY_ENV=staging
```

**目前實作未串接真實金流**。`PATCH /api/orders/:id/pay` 為「模擬付款」：

- 接受 body `{ action: "success" | "fail" }`。
- 直接將訂單 `status` 改為 `paid` 或 `failed`（**沒有實際呼叫金流商**）。
- 商業約束：訂單必須是 `status === 'pending'` 才能付款，否則回 400 `INVALID_STATUS`。

若未來要整合 ECPay：

- 建立訂單時應同時生成 ECPay 付款表單 / URL（CheckMacValue 由 hash key/iv 計算）。
- 接收 ECPay 的 ReturnURL / OrderResultURL callback，驗證 CheckMacValue 後更新 `orders.status`。
- 環境變數 `ECPAY_ENV` 用於切換 staging（`payment-stage.ecpay.com.tw`）與正式（`payment.ecpay.com.tw`）。

## 9. 資料流範例

### 加入購物車（會員）

```
Browser                Server                       DB
  │ (1) 已登入 → localStorage flower_token
  │
  ├── POST /api/cart ──┐
  │   Authorization: Bearer <jwt>
  │   X-Session-Id: <uuid> (一律帶，但會員模式下會被忽略)
  │   Body: { productId, quantity: 1 }
  │                    ↓
  │              sessionMiddleware → req.sessionId
  │              dualAuth → jwt.verify → req.user
  │                    ↓
  │              productRoutes handler
  │                    ├── SELECT products WHERE id ─────→ products
  │                    ├── SELECT cart_items
  │                    │    WHERE product_id=? AND user_id=? → cart_items
  │                    └── INSERT or UPDATE cart_items   → cart_items
  │ ←── 200 { data: {id, product_id, quantity}, error: null, message: '已加入購物車' }
```

### 結帳（建立訂單）

```
POST /api/orders { recipientName, recipientEmail, recipientAddress }
   ↓
authMiddleware → req.user
   ↓
驗證收件人欄位 + email regex
   ↓
SELECT cart_items JOIN products → 取得購物車內容
   ↓
若購物車為空 → 400 CART_EMPTY
若任一商品 quantity > stock → 400 STOCK_INSUFFICIENT '商品名稱: ...'
   ↓
計算 totalAmount = Σ price × quantity
   ↓
db.transaction(() => {
  INSERT INTO orders (...)
  for each cart_item:
    INSERT INTO order_items (...) /* 快照 product_name, product_price */
    UPDATE products SET stock = stock - ? WHERE id = ?
  DELETE FROM cart_items WHERE user_id = ?
})
   ↓
回傳 201 { data: { id, order_no, total_amount, status: 'pending', items, created_at } }
```
