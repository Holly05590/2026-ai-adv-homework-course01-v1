# 綠界 ECPay 金流串接（AIO + 本地端主動查詢）

> 狀態：✅ 完成 | 日期：2026-06-07

## 需求

在既有「商品 → 購物車 → 結帳」流程中加入綠界金流，並確保可付款成功。
**限制**：本專案僅運行於本地端，無法接收綠界 Server-to-Server 通知（ReturnURL，
localhost 無法被綠界伺服器呼叫）。因此付款結果改由**本地端主動呼叫綠界查詢 API
（QueryTradeInfo/V5）驗證**，不信任前端帶回的結果。

## 方案

採用 **AIO 全方位金流（CMV-SHA256）**：

```
訂單(pending) ──[POST /checkout]──► 前端組 form 自動送出 ──► 綠界付款頁
                                                              │
消費者完成付款（測試卡 4311-9522-2222-2222 / 3DS 1234）       │
                                                              ▼
瀏覽器導回 OrderResultURL (/api/payments/ecpay/result, localhost 瀏覽器可達)
                                                              │
            ┌──── 後端「主動查詢綠界」QueryTradeInfo ◄────────┘
            ▼
   驗證 CheckMacValue + TradeStatus=1 ──► 更新訂單為 paid ──► 導回訂單頁
```

> 信用卡為即時付款，付款後查詢可立即取得 `TradeStatus=1`，最適合主動查詢驗證。
> ReturnURL 仍會送給綠界（必填欄位），但本地端不依賴它。

## 變更檔案

| 檔案 | 內容 |
|------|------|
| `src/services/ecpay.js` | 新增。CheckMacValue(SHA256/ecpayUrlEncode) 產生與驗證、建立付款參數、`queryTradeInfo` 主動查詢。已用官方 test-vectors 驗證 |
| `src/routes/ecpayRoutes.js` | 新增。`POST /checkout/:orderId`、`POST /result`(OrderResultURL)、`POST /notify`(ReturnURL 佔位)、`POST /verify/:orderId`(主動查詢) |
| `src/database.js` | orders 表新增 `merchant_trade_no` / `ecpay_trade_no` / `payment_type` / `paid_at`，含既有 DB 的 migration |
| `app.js` | 掛載 `/api/payments/ecpay` |
| `public/js/pages/order-detail.js` | 「前往綠界付款」+「確認付款結果」，導回後自動對帳 |
| `views/pages/order-detail.ejs` | 付款按鈕 UI |
| `tests/ecpay.test.js` | 新增。CMV 向量、checkout/verify 端點（查詢以 mock 避免外部網路） |

## 端點

| 方法 | 路徑 | 認證 | 說明 |
|------|------|:----:|------|
| POST | `/api/payments/ecpay/checkout/:orderId` | JWT | 回傳綠界付款 action + 含 CheckMacValue 參數 |
| POST | `/api/payments/ecpay/result` | 無 | OrderResultURL：綠界導回，後端主動查詢後導向訂單頁 |
| POST | `/api/payments/ecpay/notify` | 無 | ReturnURL 佔位（本地收不到），仍回 `1\|OK` |
| POST | `/api/payments/ecpay/verify/:orderId` | JWT | 手動觸發主動查詢並對帳（fallback） |

## 環境變數（`.env`）

```
ECPAY_MERCHANT_ID=3002607          # 測試帳號
ECPAY_HASH_KEY=pwFHCqoQZGmho4w6
ECPAY_HASH_IV=EkRm7iFT261dpevs
ECPAY_ENV=staging                  # production 切換正式環境
BASE_URL=http://localhost:3001
```

## 驗證

- CheckMacValue 通過官方 7 組 test-vectors（SHA256/MD5）
- 實際連線綠界測試環境 QueryTradeInfo：請求 CheckMacValue 被接受、回應 CheckMacValue 驗證通過
- 全套測試 42 passed（含新增 10 項）

## 上線注意（正式環境）

- 換成正式 MerchantID/HashKey/HashIV，`ECPAY_ENV=production`，`BASE_URL` 改為 HTTPS 公開網域
- 正式環境應補上可公開訪問的 ReturnURL（Server Notify）+ 冪等處理，主動查詢作為對帳備援
- ReturnURL/OrderResultURL 僅支援 80/443 埠，不可放 CDN 後方
- 詳見 `.claude/skills/ecpay/guides/16-go-live-checklist.md`
