# Changelog

本檔案紀錄專案的所有重要變更。
格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號遵循 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

## [Unreleased]

### Added
- 初版 `docs/` 文件結構：README、ARCHITECTURE、DEVELOPMENT、FEATURES、TESTING、CHANGELOG、plans/、plans/archive/。
- 專案入口 `CLAUDE.md`，提供 Claude Code / 開發者快速入口與規則總覽。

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
