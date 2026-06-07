# Changelog

本檔案紀錄專案的所有重要變更。
格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號遵循 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

## [Unreleased]

### Added
- **綠界 ECPay 金流串接（AIO 全方位金流，CMV-SHA256）**：
  - 新增 `src/services/ecpay.js`：CheckMacValue 產生／驗證（SHA256 + `ecpayUrlEncode`，timing-safe）、`buildCheckoutParams`、`genMerchantTradeNo`、`queryTradeInfo`（主動查詢 QueryTradeInfo/V5）、`isTradePaid`（含測試環境信用卡中繼碼特例）。
  - 新增 `src/routes/ecpayRoutes.js`，掛載於 `/api/payments/ecpay`：`POST /checkout/:orderId`（Bearer）、`POST /result`（OrderResultURL）、`POST /notify`（ReturnURL 佔位，回 `1|OK`）、`POST /verify/:orderId`（Bearer，主動對帳）。
  - **本地端主動查詢對帳**：因 `localhost` 收不到綠界 Server-to-Server 通知，付款結果一律由後端主動呼叫綠界查詢確認，不信任前端帶回的結果。
  - 前台訂單詳情頁改用綠界付款：「前往綠界付款」（動態組 form 整頁跳轉）與「確認付款結果」（主動對帳），導回後自動對帳。
  - 新增錯誤碼 `ECPAY_QUERY_FAILED`（502，查詢綠界失敗）。
- 初版 `docs/` 文件結構：README、ARCHITECTURE、DEVELOPMENT、FEATURES、TESTING、CHANGELOG、plans/、plans/archive/。
- 專案入口 `CLAUDE.md`，提供 Claude Code / 開發者快速入口與規則總覽。

### Changed
- `orders` 資料表新增綠界金流欄位 `merchant_trade_no`（UNIQUE）、`ecpay_trade_no`、`payment_type`、`paid_at`；既有 `database.sqlite` 由 `migrateOrdersEcpayColumns()` 於啟動時自動 `ALTER TABLE` 補欄位。
- `.env.example` 新增 `ECPAY_CHOOSE_PAYMENT`（付款方式，預設 `ALL`）。
- `PATCH /api/orders/:id/pay`（模擬付款）保留供測試，但前台改以綠界金流為主要付款方式。

### Tests
- 新增 `tests/ecpay.test.js`：CheckMacValue 官方測試向量、`isTradePaid` 判斷、`buildCheckoutParams`，以及 checkout / verify / result 端點整合測試（查詢以 `vi.spyOn` mock 避免外部網路）。
- 補上付款失敗路徑：`/result` 在交易未成立（如信用卡被拒，TradeStatus=10200095）時導回 `payment=failed` 且訂單維持 `pending`（綠界路徑不會轉成 `failed`）；以及 `/result` 查無對應訂單時導回 `/orders?payment=failed`。

---

## [1.0.0] — 初始版本

### Added
- **認證模組**：`POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/profile`；JWT (HS256, 7 天) + bcrypt。
- **商品模組（前台）**：`GET /api/products`（分頁）、`GET /api/products/:id`。
- **購物車模組**：`GET/POST/PATCH/DELETE /api/cart[/:itemId]`，採用 dualAuth（JWT 或 X-Session-Id 二擇一）。
- **訂單模組**：`POST/GET/GET-:id /api/orders`、`PATCH /api/orders/:id/pay`（模擬付款）；建立訂單採用 SQLite transaction 同時新增訂單、扣庫存、清空購物車。
- **後台商品管理**：`GET/POST/PUT/DELETE /api/admin/products[/:id]`；刪除時若有 pending 訂單會擋下。
- **後台訂單管理**：`GET /api/admin/orders`（含 status 篩選）、`GET /api/admin/orders/:id`（含 user 資訊）。
- **EJS + Vue 3 前後台頁面**：首頁、商品詳情、購物車、結帳、登入、訂單列表、訂單詳情、後台商品管理、後台訂單管理、404。
- **OpenAPI 3.0 規格產生**：`npm run openapi` 從 routes JSDoc 註解產生 `openapi.json`。
- **統一 API 回應格式**：`{ data, error, message }`，含完整 error code 對照。
- **`errorHandler`** middleware：500 一律回安全訊息，4xx 依 `err.isOperational` 決定是否露出原訊息。
- **Seed 資料**：admin 帳號 (`admin@hexschool.com` / `12345678`) + 8 筆花卉商品。
- **測試套件**：6 個 vitest 檔案、`tests/setup.js` 共用 helper，**固定順序、序列化執行**。

### Tech stack
- Backend: Node.js + Express 4 + better-sqlite3 + jsonwebtoken + bcrypt + uuid + ejs + dotenv + swagger-jsdoc + cors。
- Frontend: Vue 3 (CDN) + Tailwind CSS 4。
- Tests: vitest + supertest。

[Unreleased]: #unreleased
[1.0.0]: #100--初始版本
