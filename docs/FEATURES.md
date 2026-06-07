# 功能清單與完成狀態

> 狀態圖例：✅ 已完成 ｜ 🚧 開發中 ｜ 📋 規劃中 ｜ ⏸️ 暫停

## 總覽

| 模組 | 功能 | 狀態 |
|------|------|------|
| 認證 | 註冊、登入、取得 profile | ✅ |
| 商品（前台） | 列表（分頁）、詳情 | ✅ |
| 購物車 | 加入、查看、修改數量、移除（雙模式認證） | ✅ |
| 訂單 | 建立、列表、詳情、模擬付款（保留供測試） | ✅ |
| 金流整合（ECPay） | AIO 全方位金流 + 本地端主動查詢對帳 | ✅ |
| 後台商品 | 列表、新增、編輯、刪除（有 pending 訂單時擋下） | ✅ |
| 後台訂單 | 列表（含 status 篩選）、詳情（含 user 資訊） | ✅ |
| 頁面渲染 | 前台 9 頁、後台 2 頁（EJS + Vue 3 漸進式增強） | ✅ |
| OpenAPI 文件 | `npm run openapi` 從 JSDoc 產生 | ✅ |
| 訪客購物車合併（登入後） | **未實作** | 📋 |
| 商品搜尋 / 分類 | **未實作** | 📋 |
| 訂單取消 / 退款 | **未實作** | 📋 |

---

## 1. 認證模組（`/api/auth`）

### 1.1 註冊　`POST /api/auth/register`　✅

**行為**

新使用者註冊。註冊成功後**立即簽發 JWT token 並回傳**，使用者註冊後即為登入狀態，無需再次呼叫 login。

- 強制驗證：
  - `email`、`password`、`name` 三個欄位必填。
  - `email` 須符合 regex `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`（簡易格式檢查）。
  - `password` 至少 6 個字元。
- 唯一性：以 email 查詢 users 表，若已存在則拒絕。
- 密碼處理：以 `bcrypt.hashSync(password, 10)` 雜湊（測試環境用成本 1）。
- 角色：固定為 `'user'`（不可由 client 指定）。
- ID：UUID v4。

**請求 body**（camelCase 慣例，但這裡與 DB 同名所以是 lowercase）

| 欄位 | 型別 | 必填 | 說明 |
|------|------|------|------|
| `email` | string | ✅ | 須符合格式 |
| `password` | string | ✅ | ≥ 6 字元 |
| `name` | string | ✅ |  |

**回應 201**

```json
{
  "data": {
    "user": { "id": "...", "email": "...", "name": "...", "role": "user" },
    "token": "eyJhbGciOi..."
  },
  "error": null,
  "message": "註冊成功"
}
```

**錯誤情境**

| HTTP | error | message | 觸發 |
|------|-------|---------|------|
| 400 | `VALIDATION_ERROR` | `email、password、name 為必填欄位` | 任一欄位缺失 |
| 400 | `VALIDATION_ERROR` | `Email 格式不正確` | regex 不符 |
| 400 | `VALIDATION_ERROR` | `密碼至少需要 6 個字元` | password.length < 6 |
| 409 | `CONFLICT` | `Email 已被註冊` | email 已存在 |

### 1.2 登入　`POST /api/auth/login`　✅

**行為**

驗證 email + password，成功回傳 JWT token（有效 7 天）+ user 物件。

- 必填：`email`、`password`。
- 密碼驗證：`bcrypt.compareSync(password, user.password_hash)`。
- 為了避免帳號列舉攻擊，**帳號不存在與密碼錯誤回相同訊息**「Email 或密碼錯誤」。

**請求 body**

| 欄位 | 型別 | 必填 |
|------|------|------|
| `email` | string | ✅ |
| `password` | string | ✅ |

**回應 200**

```json
{
  "data": {
    "user": { "id": "...", "email": "...", "name": "...", "role": "user" | "admin" },
    "token": "eyJ..."
  },
  "error": null,
  "message": "登入成功"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `email 和 password 為必填欄位` |
| 401 | `UNAUTHORIZED` | `Email 或密碼錯誤`（含帳號不存在與密碼錯誤兩種情況） |

### 1.3 取得個人資料　`GET /api/auth/profile`　✅

**行為**

需要 `Authorization: Bearer <jwt>`。回傳當前使用者的 id、email、name、role、created_at（不含密碼 hash）。

- `authMiddleware` 已驗證並寫入 `req.user`。
- handler 仍會查 DB 補上 `created_at` 等欄位（authMiddleware 只查 id 確認存在）。

**回應 200**

```json
{
  "data": {
    "id": "...",
    "email": "...",
    "name": "...",
    "role": "user",
    "created_at": "2026-06-07 10:33:00"
  },
  "error": null,
  "message": "成功"
}
```

**錯誤情境**

| HTTP | error | 觸發 |
|------|-------|------|
| 401 | `UNAUTHORIZED` | 沒帶 Authorization / token 過期或無效 |
| 401 | `UNAUTHORIZED` | token 解出的 userId 在 DB 中不存在（authMiddleware 已擋下） |
| 404 | `NOT_FOUND` | handler 內二次查詢時找不到（理論上不會發生） |

---

## 2. 商品模組（前台 `/api/products`）

### 2.1 商品列表　`GET /api/products`　✅

**行為**

公開（不需登入）。回傳分頁後的商品列表，依 `created_at` 倒序。

**查詢參數**

| 參數 | 型別 | 預設值 | 範圍 |
|------|------|--------|------|
| `page` | integer | `1` | clamped `Math.max(1, parseInt(...) || 1)` |
| `limit` | integer | `10` | clamped `Math.max(1, Math.min(100, parseInt(...) || 10))` |

**回應 200**

```json
{
  "data": {
    "products": [
      {
        "id": "...", "name": "...", "description": "...",
        "price": 1680, "stock": 30,
        "image_url": "https://...",
        "created_at": "...", "updated_at": "..."
      }
    ],
    "pagination": { "total": 8, "page": 1, "limit": 10, "totalPages": 1 }
  },
  "error": null,
  "message": "成功"
}
```

### 2.2 商品詳情　`GET /api/products/:id`　✅

**行為**

公開。回傳單一商品所有欄位。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 404 | `NOT_FOUND` | `商品不存在` |

---

## 3. 購物車模組（`/api/cart`）

### 雙模式認證機制（非標準，重要）

`/api/cart/*` 的所有端點皆使用 cartRoutes 內部定義的 `dualAuth` middleware（**非全域 authMiddleware**）：

1. **若 `Authorization: Bearer <jwt>` 存在**：
   - 驗 JWT，並查 DB 確認使用者存在。
   - 成功 → `req.user` 設定，使用 `user_id` 作為 cart_items owner。
   - **若 Authorization 存在但 token 無效 → 直接回 401**（**不會 fallback 到 session**）。
2. **若 Authorization 不存在但 `X-Session-Id` header 存在**：
   - 使用 `session_id` 作為 cart_items owner。
3. **兩者皆無**：回 401。

**前端實作（`public/js/auth.js`）**：`Auth.getAuthHeaders()` 一律會送 `X-Session-Id`（自動生成的 UUID 並存於 localStorage），若有 token 也會帶 `Authorization`。後端則優先用 token。

> **目前未實作「登入時將訪客 (session) 購物車合併到使用者 (user_id) 購物車」的邏輯**。登入前後是分開的兩個購物車。

### 3.1 查看購物車　`GET /api/cart`　✅

**行為**

回傳當前 owner（user 或 session）的所有購物車項目（含 product 詳情，JOIN 計算），以及總金額。

**回應 200**

```json
{
  "data": {
    "items": [
      {
        "id": "<cart_item_id>",
        "product_id": "...",
        "quantity": 2,
        "product": { "name": "...", "price": 1680, "stock": 30, "image_url": "..." }
      }
    ],
    "total": 3360
  },
  "error": null,
  "message": "成功"
}
```

`total` 由後端計算：`Σ product.price × quantity`。

### 3.2 加入購物車　`POST /api/cart`　✅

**行為**

- 必填：`productId`。
- `quantity` 預設 `1`，須為**正整數**（`parseInt + Number.isInteger + >= 1`）。
- 查 product 確認存在 → 否則 404。
- 查 cart_items 是否已存在相同 `(product_id, owner)`：
  - **若已存在 → quantity 累加（不是覆寫）**。累加後若超過 product.stock → 400 `STOCK_INSUFFICIENT`。
  - 若不存在 → 新建一筆。建立前檢查 qty 是否超過 stock。

**請求 body**

| 欄位 | 型別 | 必填 | 預設 | 說明 |
|------|------|------|------|------|
| `productId` | string | ✅ | — | 商品 ID |
| `quantity` | integer | ❌ | `1` | 必須為正整數 |

**回應 200**

```json
{
  "data": { "id": "<cart_item_id>", "product_id": "...", "quantity": 3 },
  "error": null,
  "message": "已加入購物車"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `productId 為必填欄位` |
| 400 | `VALIDATION_ERROR` | `quantity 必須為正整數` |
| 400 | `STOCK_INSUFFICIENT` | `庫存不足`（含累加後超過、或新建時就超過） |
| 401 | `UNAUTHORIZED` | dualAuth 失敗（同前述機制） |
| 404 | `NOT_FOUND` | `商品不存在` |

### 3.3 修改數量　`PATCH /api/cart/:itemId`　✅

**行為**

- `quantity` 必填，正整數。
- 必須是 owner 自己的 cart item，否則 404（出於資訊隱蔽：別人的 item 對自己等同不存在）。
- 檢查新數量不超過該商品庫存。

**回應 200**

```json
{
  "data": { "id": "<itemId>", "product_id": "...", "quantity": 3 },
  "error": null,
  "message": "數量已更新"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `quantity 必須為正整數` |
| 400 | `STOCK_INSUFFICIENT` | `庫存不足` |
| 404 | `NOT_FOUND` | `購物車項目不存在` |

### 3.4 移除購物車項目　`DELETE /api/cart/:itemId`　✅

**行為**

刪除 owner 自己的 cart item。

**回應 200**

```json
{ "data": null, "error": null, "message": "已從購物車移除" }
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 404 | `NOT_FOUND` | `購物車項目不存在` |

---

## 4. 訂單模組（`/api/orders`）

**整支 router 套用 `authMiddleware`**（會員專屬，訪客無法下單）。

### 4.1 建立訂單　`POST /api/orders`　✅

**行為**

從當前使用者的購物車建立一筆訂單。**整個流程包在 `db.transaction()` 內**，確保原子性。

**步驟：**

1. 驗證收件人三個欄位皆有提供：`recipientName`、`recipientEmail`、`recipientAddress`。
2. 驗證 `recipientEmail` 格式（同 register 用的 regex）。
3. 撈出當前使用者的購物車（JOIN products）。
4. 若購物車為空 → 400 `CART_EMPTY`。
5. 檢查每個 item 的 `quantity` 是否 ≤ `product.stock`，**若有任一不足，將所有不足商品名稱串接後回 400 `STOCK_INSUFFICIENT`**（訊息格式：`以下商品庫存不足：商品A, 商品B`）。
6. 計算 `totalAmount = Σ price × quantity`。
7. 生成 `orderId` (UUID v4)、`orderNo`（格式 `ORD-YYYYMMDD-XXXXX`，XXXXX = UUID v4 前 5 字 toUpperCase）。
8. **Transaction**:
   - INSERT 一筆 `orders` row。
   - 對每個 cart item INSERT 一筆 `order_items`（**快照 product_name 與 product_price**，避免商品改名 / 改價影響歷史訂單）。
   - UPDATE `products.stock -= quantity`。
   - DELETE 該使用者的所有 cart_items。
9. 回應 201 + 新建訂單資料（含 items array）。

**請求 body**

| 欄位 | 型別 | 必填 |
|------|------|------|
| `recipientName` | string | ✅ |
| `recipientEmail` | string | ✅（須符 email 格式） |
| `recipientAddress` | string | ✅ |

**回應 201**

```json
{
  "data": {
    "id": "...",
    "order_no": "ORD-20260607-A1B2C",
    "total_amount": 3360,
    "status": "pending",
    "items": [
      { "product_name": "粉色玫瑰花束", "product_price": 1680, "quantity": 2 }
    ],
    "created_at": "..."
  },
  "error": null,
  "message": "訂單建立成功"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `收件人姓名、Email 和地址為必填欄位` |
| 400 | `VALIDATION_ERROR` | `Email 格式不正確` |
| 400 | `CART_EMPTY` | `購物車為空` |
| 400 | `STOCK_INSUFFICIENT` | `以下商品庫存不足：<商品名稱列表>` |
| 401 | `UNAUTHORIZED` | 未帶 token 或 token 無效 |

### 4.2 自己的訂單列表　`GET /api/orders`　✅

**行為**

回傳當前使用者所有訂單的精簡資訊（不含明細），依 `created_at` 倒序。**無分頁**（目前資料量小）。

**回應 200**

```json
{
  "data": {
    "orders": [
      { "id": "...", "order_no": "ORD-...", "total_amount": 3360, "status": "pending", "created_at": "..." }
    ]
  },
  "error": null,
  "message": "成功"
}
```

### 4.3 訂單詳情　`GET /api/orders/:id`　✅

**行為**

回傳訂單完整資料（含 items array）。**會檢查 `user_id = req.user.userId`，無法查別人的訂單**。

**回應 200**

```json
{
  "data": {
    "id": "...", "order_no": "...", "user_id": "...",
    "recipient_name": "...", "recipient_email": "...", "recipient_address": "...",
    "total_amount": 3360, "status": "pending",
    "created_at": "...",
    "items": [
      { "id": "...", "order_id": "...", "product_id": "...", "product_name": "...", "product_price": 1680, "quantity": 2 }
    ]
  },
  "error": null,
  "message": "成功"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 404 | `NOT_FOUND` | `訂單不存在`（包含「訂單存在但不屬於你」的情況，避免洩漏存在性） |

### 4.4 模擬付款　`PATCH /api/orders/:id/pay`　✅

**行為**

模擬付款（**此端點本身不呼叫真實金流商**；真實金流見 [§5 綠界金流模組](#5-綠界金流模組apipaymentsecpay)）。將訂單 `status` 從 `pending` 改為 `paid` 或 `failed`。

- 必填 body：`action`，必須為 `"success"` 或 `"fail"`。
- 訂單必須屬於當前使用者，否則 404。
- 訂單 status 必須是 `pending`，否則 400 `INVALID_STATUS`。
- mapping：`success → paid`、`fail → failed`。

**請求 body**

| 欄位 | 型別 | 必填 | enum |
|------|------|------|------|
| `action` | string | ✅ | `"success"` \| `"fail"` |

**回應 200**

```json
{
  "data": { "id": "...", "order_no": "...", "total_amount": 3360, "status": "paid", "items": [...] },
  "error": null,
  "message": "付款成功"   /* 或 "付款失敗" */
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `action 必須為 success 或 fail` |
| 400 | `INVALID_STATUS` | `訂單狀態不是 pending，無法付款` |
| 404 | `NOT_FOUND` | `訂單不存在` |

> **注意：付款失敗時不會還原已扣的庫存**。若需要該行為，須在新功能規劃時加入。

> **此端點為早期「模擬付款」機制，目前仍保留（供測試與快速切換訂單狀態），但前台訂單詳情頁已改用真實的綠界金流（見 [§5 綠界金流模組](#5-綠界金流模組apipaymentsecpay)）。** 兩者都會把訂單從 `pending` 改為 `paid` / `failed`，但綠界流程的 `paid` 必須通過「本地端主動查詢綠界」驗證才會寫入。

---

## 5. 綠界金流模組（`/api/payments/ecpay`）

整合綠界 ECPay **AIO 全方位金流（CMV-SHA256）**，讓既有「商品 → 購物車 → 結帳」流程可實際完成信用卡等付款。實作邏輯位於 `src/services/ecpay.js`（加解密、建立付款參數、查詢）與 `src/routes/ecpayRoutes.js`（端點）。

### 設計重點：本地端主動查詢對帳（不信任前端帶回的結果）

本專案僅運行於本地端，**綠界的 Server-to-Server 通知（ReturnURL）無法送達 `localhost`**。因此付款結果一律改由本地端「主動呼叫綠界 QueryTradeInfo/V5」確認，再決定是否把訂單標記為 `paid`。前端導回時帶的付款結果欄位**不被信任**，僅作為 UI 提示。

完整付款流程：

```
訂單(pending) ──[POST /checkout/:orderId]──► 後端產生含 CheckMacValue 的參數
        │                                          │
        │  前端用回傳參數動態組 <form> 自動 POST   │
        ▼                                          ▼
  消費者在綠界付款頁完成付款（測試卡 4311-9522-2222-2222 / 3DS 1234）
        │
        ▼  綠界以 Form POST 把「瀏覽器」導回 OrderResultURL（localhost 瀏覽器可達）
  POST /api/payments/ecpay/result
        │
        └──► 後端「主動查詢綠界」QueryTradeInfo
                 │ 驗證 CheckMacValue + 判斷已付款
                 ▼
            更新訂單為 paid ──► 302 導回 /orders/:id?payment=success|failed
```

### 付款狀態判斷（`isTradePaid`）

綠界 `TradeStatus`：`0`=未付款、`1`=已付款、`10200095`=交易未成立、`10200163`=BNPL 申請失敗。判斷規則：

1. **CheckMacValue 未驗證通過 → 一律視為未付款**（防偽）。
2. `TradeStatus === '1'` → 已付款（正式環境主要路徑）。
3. 明確失敗碼（`0`、`10200047`、`10200095`、`10200058`、`10200115`、`10200163`）→ 未付款。
4. **測試環境信用卡特例**：綠界 Stage 信用卡授權成功後，`QueryTradeInfo` 不會把 `TradeStatus` 進位到 `1`（會回中繼碼如 `10100058` 且 `PaymentDate` 為空），但會帶真實 `TradeNo` 與相符金額。因此「驗證通過 + 有真實 `TradeNo` + 金額相符 + 非明確失敗碼」也視為已付款，使本地端對帳在測試環境亦可運作。

> 對帳具**冪等性**：只有當訂單仍為 `pending` 時才會更新；交易未成立或未付款則維持 `pending` 讓使用者重試。

### 5.1 建立綠界付款　`POST /api/payments/ecpay/checkout/:orderId`　✅

**行為**（需 `Authorization: Bearer <jwt>`）

- 訂單必須屬於當前使用者，否則 404。
- 訂單 status 必須是 `pending`，否則 400 `INVALID_STATUS`。
- 每次結帳都會產生一組**全新的 `MerchantTradeNo`**（綠界要求永久唯一，格式 `FL` + base36 時間 + 3 碼亂數，≤20 英數字），並寫回 `orders.merchant_trade_no`。
- `ItemName` 由訂單明細組成（`商品名稱 x數量` 以 `#` 串接），並消毒控制字元與特殊字元。
- 回傳綠界付款頁 `action` URL 與含 `CheckMacValue` 的 `params`，由前端組成隱藏 `<form>` 自動 POST 至綠界（整頁跳轉）。

**回應 200**

```json
{
  "data": {
    "action": "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5",
    "params": {
      "MerchantID": "3002607",
      "MerchantTradeNo": "FLLXXXXXXABC",
      "MerchantTradeDate": "2026/06/07 15:40:11",
      "PaymentType": "aio",
      "TotalAmount": 3360,
      "TradeDesc": "花漾生活訂單 ORD-20260607-A1B2C",
      "ItemName": "粉色玫瑰花束 x2",
      "ReturnURL": "http://localhost:3001/api/payments/ecpay/notify",
      "ChoosePayment": "ALL",
      "EncryptType": 1,
      "OrderResultURL": "http://localhost:3001/api/payments/ecpay/result",
      "ClientBackURL": "http://localhost:3001/orders/<id>?payment=cancel",
      "CheckMacValue": "..."
    }
  },
  "error": null,
  "message": "成功"
}
```

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `INVALID_STATUS` | `訂單狀態不是 pending，無法付款` |
| 401 | `UNAUTHORIZED` | 未帶 token 或 token 無效 |
| 404 | `NOT_FOUND` | `訂單不存在` |

### 5.2 付款完成導回　`POST /api/payments/ecpay/result`　✅

**行為**（OrderResultURL，**無認證**，由綠界以 Form POST 觸發瀏覽器導回）

- 以 body 的 `MerchantTradeNo` 反查訂單；查無 → 302 導向 `/orders?payment=failed`。
- **後端主動呼叫 `queryTradeInfo` 驗證**（附帶預期金額比對），通過則把訂單更新為 `paid`。
- 最後 302 導回 `/orders/:id?payment=success`（已付款）或 `?payment=failed`（尚未收到付款）。
- 不信任此處 body 帶回的付款欄位，僅用 `MerchantTradeNo` 定位訂單。

### 5.3 Server 通知佔位　`POST /api/payments/ecpay/notify`　✅

**行為**（ReturnURL，**無認證**）

- 本地端收不到綠界 Server-to-Server 通知（`localhost` 無法被綠界伺服器呼叫），此端點為綠界**必填欄位的佔位**。
- 若日後透過 tunnel 對外，收到通知時同樣以主動查詢確認後對帳。
- **無論結果如何都回應純文字 `1|OK`**，避免綠界重送。

### 5.4 主動查詢對帳　`POST /api/payments/ecpay/verify/:orderId`　✅

**行為**（需 `Authorization: Bearer <jwt>`）

付款結果確認的**可信來源**，也是前端「確認付款結果」按鈕與導回後自動對帳所呼叫的端點。

- 訂單必須屬於當前使用者，否則 404。
- 訂單尚未發起綠界付款（無 `merchant_trade_no`）→ 400 `VALIDATION_ERROR`。
- 呼叫綠界 `QueryTradeInfo/V5`，驗證回應 CheckMacValue 與金額後，依 `isTradePaid` 判斷並（冪等地）更新訂單。
- 查詢綠界失敗（網路/逾時等）→ 502 `ECPAY_QUERY_FAILED`。

**回應 200**

```json
{
  "data": {
    "id": "...", "order_no": "ORD-...", "status": "paid",
    "merchant_trade_no": "FLLXXXXXXABC",
    "ecpay_trade_no": "2606071200566554",
    "payment_type": "Credit_CreditCard",
    "paid_at": "2026/06/07 12:00:00",
    "items": [ ... ],
    "trade_status": "1",
    "paid": true
  },
  "error": null,
  "message": "付款成功"
}
```

> 未收到付款時 `status` 維持 `pending`、`paid: false`、`message` 為 `尚未收到付款`。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `此訂單尚未發起綠界付款` |
| 401 | `UNAUTHORIZED` | 未帶 token 或 token 無效 |
| 404 | `NOT_FOUND` | `訂單不存在` |
| 502 | `ECPAY_QUERY_FAILED` | `查詢綠界付款結果失敗，請稍後再試` |

### 環境變數

| 變數 | 預設 | 說明 |
|------|------|------|
| `ECPAY_MERCHANT_ID` | `3002607` | 綠界商店代號（預設為測試帳號） |
| `ECPAY_HASH_KEY` | `pwFHCqoQZGmho4w6` | HashKey（測試帳號） |
| `ECPAY_HASH_IV` | `EkRm7iFT261dpevs` | HashIV（測試帳號） |
| `ECPAY_ENV` | `staging` | `production` 切換正式環境端點 |
| `ECPAY_CHOOSE_PAYMENT` | `ALL` | 付款方式；`ALL` 顯示全部，或指定單一如 `Credit` |
| `BASE_URL` | `http://localhost:3001` | 組 OrderResultURL / ReturnURL / ClientBackURL 用 |

> 上線正式環境須換成正式商店金鑰、`ECPAY_ENV=production`、`BASE_URL` 改 HTTPS 公開網域，並補上可公開訪問的 ReturnURL（Server Notify）+ 冪等處理，主動查詢作為對帳備援。

---

## 6. 後台商品管理（`/api/admin/products`）

**整支 router 套用 `authMiddleware, adminMiddleware`**。非 admin 一律 403。

### 5.1 後台商品列表　`GET /api/admin/products`　✅

行為與前台 `GET /api/products` **完全相同**（分頁邏輯一樣）；差別只在於需要 admin 權限。**未實作搜尋／篩選功能**。

### 5.2 新增商品　`POST /api/admin/products`　✅

**行為**

- `name` 必填。
- `price` 必填，**必須是 `Number.isInteger(price) && price > 0`**（不接受字串 / 浮點數）。
- `stock` 必填，**必須是 `Number.isInteger(stock) && stock >= 0`**。
- `description`、`image_url` 選填（會以 NULL 寫入）。

**請求 body**

| 欄位 | 型別 | 必填 | 限制 |
|------|------|------|------|
| `name` | string | ✅ | |
| `description` | string | ❌ | |
| `price` | integer | ✅ | `> 0` |
| `stock` | integer | ✅ | `>= 0` |
| `image_url` | string | ❌ | |

**回應 201**：完整 product 物件。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `name 為必填欄位` |
| 400 | `VALIDATION_ERROR` | `price 必須為正整數` |
| 400 | `VALIDATION_ERROR` | `stock 必須為非負整數` |
| 401 / 403 | — | 未登入 / 非 admin |

### 5.3 編輯商品　`PUT /api/admin/products/:id`　✅

**行為（部分更新 PATCH-like 語義，雖然是 PUT）**

- 先查商品是否存在 → 否則 404。
- **未傳的欄位保留原值**（語義上類似 PATCH）。
- 已傳的欄位仍會做型別驗證：
  - `name` 若傳但為空字串 → 400。
  - `price` 若傳須為正整數。
  - `stock` 若傳須為非負整數。
- UPDATE 時會同時更新 `updated_at = datetime('now')`。

**回應 200**：更新後的完整 product 物件。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 400 | `VALIDATION_ERROR` | `商品名稱不能為空` / `price 必須為正整數` / `stock 必須為非負整數` |
| 404 | `NOT_FOUND` | `商品不存在` |

### 5.4 刪除商品　`DELETE /api/admin/products/:id`　✅

**行為**

- 先查商品是否存在 → 否則 404。
- **檢查是否有任何 `order_items` 屬於此商品、且該訂單 status 為 `pending`**（JOIN orders）→ 若有則 409 `'此商品存在未完成的訂單，無法刪除'`。
- 否則直接 DELETE。

**注意**：
- 已付款 (`paid`) / 已失敗 (`failed`) 的訂單**不會擋下刪除**（因 order_items 已快照 name/price，刪掉商品不影響歷史訂單顯示）。
- 不會檢查購物車中是否還有此商品（刪除後購物車 JOIN 會空）。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 404 | `NOT_FOUND` | `商品不存在` |
| 409 | `CONFLICT` | `此商品存在未完成的訂單，無法刪除` |

---

## 7. 後台訂單管理（`/api/admin/orders`）

**整支 router 套用 `authMiddleware, adminMiddleware`**。

### 7.1 後台訂單列表　`GET /api/admin/orders`　✅

**行為**

回傳所有訂單（不限使用者），依 `created_at` 倒序，支援分頁與 status 篩選。

**查詢參數**

| 參數 | 型別 | 預設 | 說明 |
|------|------|------|------|
| `page` | integer | `1` | clamped 同前台 |
| `limit` | integer | `10` | clamped 1–100 |
| `status` | string | — | 可選 `'pending'` / `'paid'` / `'failed'`；**其他值會被忽略**（不報錯，視同未篩選） |

**回應 200**

```json
{
  "data": {
    "orders": [
      {
        "id": "...", "order_no": "...", "user_id": "...",
        "recipient_name": "...", "recipient_email": "...", "recipient_address": "...",
        "total_amount": 3360, "status": "pending", "created_at": "..."
      }
    ],
    "pagination": { "total": 5, "page": 1, "limit": 10, "totalPages": 1 }
  },
  "error": null,
  "message": "成功"
}
```

### 7.2 後台訂單詳情　`GET /api/admin/orders/:id`　✅

**行為**

回傳訂單完整資訊（含 items 與下單者 user 的 `{ name, email }`）。

**回應 200**

```json
{
  "data": {
    "id": "...", "order_no": "...", "user_id": "...",
    "recipient_name": "...", "recipient_email": "...", "recipient_address": "...",
    "total_amount": 3360, "status": "paid", "created_at": "...",
    "items": [ { "id": "...", "product_id": "...", "product_name": "...", "product_price": 1680, "quantity": 2 } ],
    "user": { "name": "...", "email": "..." }
  },
  "error": null,
  "message": "成功"
}
```

> 若使用者已被刪除 (user 查不到)，`user` 會是 `null`。

**錯誤情境**

| HTTP | error | message |
|------|-------|---------|
| 404 | `NOT_FOUND` | `訂單不存在` |

---

## 8. 頁面（EJS + Vue 3）

頁面路由本身**不檢查登入狀態**；需要登入的頁面在前端透過 `Auth.requireAuth()` / `Auth.requireAdmin()` 守門（未登入會自動轉址到 `/login?redirect=<原路徑>`）。

| 路徑 | 模板 | Vue script | 功能 |
|------|------|-----------|------|
| `/` | `pages/index.ejs` | `pages/index.js` | 商品列表 + 分頁 + 加入購物車 |
| `/products/:id` | `pages/product-detail.ejs` | `pages/product-detail.js` | 商品詳情 |
| `/cart` | `pages/cart.ejs` | `pages/cart.js` | 購物車 |
| `/checkout` | `pages/checkout.ejs` | `pages/checkout.js` | 結帳表單（要求登入） |
| `/login` | `pages/login.ejs` | `pages/login.js` | 登入 / 註冊（tab 切換）；支援 `?redirect=<path>` |
| `/orders` | `pages/orders.ejs` | `pages/orders.js` | 我的訂單（要求登入） |
| `/orders/:id` | `pages/order-detail.ejs` | `pages/order-detail.js` | 訂單詳情 +「前往綠界付款」/「確認付款結果」（要求登入；導回後自動對帳） |
| `/admin/products` | `pages/admin/products.ejs` | `pages/admin-products.js` | 後台商品 CRUD（要求 admin） |
| `/admin/orders` | `pages/admin/orders.ejs` | `pages/admin-orders.js` | 後台訂單列表 + 詳情 modal（要求 admin） |

**通知 (toast) 系統**：所有頁面共用 `views/partials/notification.ejs` + `public/js/notification.js`，呼叫 `Notification.show(message, type)` 即可顯示（type: `success` / `error` / `warning` / `info`，3 秒後自動淡出）。

---

## 9. 自動產生 OpenAPI 文件

執行 `npm run openapi` 會：

1. 由 `swagger-jsdoc` 掃描 `./src/routes/*.js`。
2. 解析每個 handler 上方的 `@openapi` JSDoc 註解。
3. 結合 `swagger-config.js` 中的全域設定（info、servers、securitySchemes）。
4. 輸出 `openapi.json` 於專案根目錄。

可將 `openapi.json` 餵給 Swagger UI、Redoc、Postman 等工具檢視 API 規格。**`openapi.json` 預設沒進 git**（建議加入 .gitignore 或由 CI 產生）。
