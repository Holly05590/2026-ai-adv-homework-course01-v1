# 花漾生活 Flower Life — 項目介紹

> 花卉電商網站 Demo。前後端整合於同一個 Express 應用：後端提供 REST API，前端以 EJS 模板 + Vue 3 (CDN) 渲染。

## 技術棧

### 後端

| 類別 | 套件 / 版本 | 用途 |
|------|------|------|
| Runtime | Node.js | 執行環境（建議 18+ LTS；綠界查詢使用內建 `fetch` 與 `crypto`） |
| Web Framework | `express` ~4.16.1 | HTTP server、路由 |
| Database | `better-sqlite3` ^12.8.0 | 同步式 SQLite client，啟用 WAL 模式 |
| Auth — Password | `bcrypt` ^6.0.0 | 密碼雜湊（成本 10；測試環境降為 1 以加速） |
| Auth — Token | `jsonwebtoken` ^9.0.2 | JWT 簽發與驗證，HS256，有效期 7 天 |
| UUID | `uuid` ^11.1.0 | 主鍵 id 與訂單編號隨機段 |
| CORS | `cors` ^2.8.5 | 跨域允許（origin 由 `FRONTEND_URL` 控制） |
| Env | `dotenv` ^16.4.7 | 讀取 `.env` 檔案 |
| Template | `ejs` ^5.0.1 | 伺服器端 HTML 模板 |
| API Docs | `swagger-jsdoc` ^6.2.8 | 從路由 JSDoc 註解產生 OpenAPI 3.0 規格 |

### 前端

| 類別 | 套件 / 版本 | 用途 |
|------|------|------|
| UI Framework | Vue 3 (CDN, prod build) | 各頁面以 `createApp().mount('#app')` 獨立掛載 |
| Styling | `tailwindcss` ^4.2.2 + `@tailwindcss/cli` ^4.2.2 | Atomic CSS；入口 `public/css/input.css`，輸出 `public/css/output.css` |
| Fonts | Google Fonts: Noto Sans TC / Noto Serif TC | 中文字體 |

### 測試

| 類別 | 套件 / 版本 | 用途 |
|------|------|------|
| Test Runner | `vitest` ^2.1.9 | 測試框架（globals 模式，相容 Jest API） |
| HTTP Testing | `supertest` ^7.2.2 | 直接打 Express app 進行 API 黑箱測試 |

## 專案結構（最頂層）

```
.
├── app.js                  # Express app 組裝（middleware、路由、404、錯誤處理）
├── server.js               # 啟動入口（檢查 JWT_SECRET、listen port）
├── generate-openapi.js     # 執行 swagger-jsdoc → openapi.json
├── swagger-config.js       # swagger-jsdoc 設定（OpenAPI info、securitySchemes、apis glob）
├── vitest.config.js        # 測試設定（sequence.files 固定順序、fileParallelism=false）
├── package.json
├── .env.example            # 環境變數範本
├── database.sqlite         # 自動建立（首次啟動時）
├── docs/                   # 文件目錄
├── public/                 # 前端靜態資源
│   ├── css/                # Tailwind input/output
│   ├── js/                 # api.js、auth.js、notification.js、header-init.js
│   └── js/pages/           # 各頁面對應的 Vue app
├── views/                  # EJS 模板
│   ├── layouts/            # front.ejs、admin.ejs
│   ├── pages/              # 前台與後台頁面
│   └── partials/           # head、header、footer、notification、admin-header、admin-sidebar
├── src/
│   ├── database.js         # better-sqlite3 連線、CREATE TABLE、seed、欄位 migration
│   ├── middleware/         # sessionMiddleware、authMiddleware、adminMiddleware、errorHandler
│   ├── services/           # 第三方整合（ecpay.js 綠界金流）
│   └── routes/             # 8 個 router 檔案（auth/products/cart/orders/ecpay + admin* + pageRoutes）
└── tests/                  # vitest 測試（setup.js + 7 個 .test.js）
```

詳細目錄與檔案用途請見 [`ARCHITECTURE.md`](./ARCHITECTURE.md)。

## 快速開始

```bash
# 1. 安裝依賴
npm install

# 2. 複製環境變數範本並編輯（JWT_SECRET 必填）
cp .env.example .env
# 用編輯器打開 .env，設定 JWT_SECRET 為任意長度足夠的字串

# 3. 啟動（會自動建置 Tailwind CSS 並啟動 server）
npm start

# 開發模式：分兩個終端機
npm run dev:css      # Terminal A：CSS watch
npm run dev:server   # Terminal B：Node server（不會自動 reload，需手動重啟）

# 執行測試
npm test

# 產生 OpenAPI 規格檔
npm run openapi
# → 在專案根目錄產生 openapi.json
```

啟動成功後，預設於 `http://localhost:3001` 提供服務：

- 前台：`/`、`/products/:id`、`/cart`、`/checkout`、`/login`、`/orders`、`/orders/:id`
- 後台（需 admin 登入）：`/admin/products`、`/admin/orders`
- API 前綴：`/api/auth/*`、`/api/products/*`、`/api/cart/*`、`/api/orders/*`、`/api/payments/ecpay/*`、`/api/admin/products/*`、`/api/admin/orders/*`

預設 admin 帳號（由 seed 建立，可由環境變數 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 覆寫）：

- Email：`admin@hexschool.com`
- 密碼：`12345678`

## 常用指令對照

| 情境 | 指令 |
|------|------|
| 一鍵啟動（包含 CSS 建置） | `npm start` |
| 開發時：只啟動 server | `npm run dev:server` |
| 開發時：CSS watch（與 dev:server 並行） | `npm run dev:css` |
| 一次性建置 CSS（壓縮版） | `npm run css:build` |
| 跑測試 | `npm test` |
| 產生 `openapi.json` | `npm run openapi` |

## 文件索引

| 文件 | 適用情境 |
|------|----------|
| [README.md](./README.md) | 第一次接觸專案、需要快速啟動 |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 想了解系統結構、目錄、資料流、API 全貌、認證機制、DB schema |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | 要新增或修改功能（新增 API、middleware、DB 欄位）、環境變數、計畫歸檔流程 |
| [FEATURES.md](./FEATURES.md) | 想知道某功能的詳細行為、請求／回應欄位、業務邏輯、錯誤碼 |
| [TESTING.md](./TESTING.md) | 要撰寫新測試、看懂測試執行順序、debug 測試問題 |
| [CHANGELOG.md](./CHANGELOG.md) | 想看歷次版本變更紀錄 |
