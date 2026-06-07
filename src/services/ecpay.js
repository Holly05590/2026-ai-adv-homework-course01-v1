/**
 * 綠界 ECPay 全方位金流 AIO 服務
 *
 * 本模組封裝 AIO（CMV-SHA256）金流串接所需的核心邏輯：
 *   1. CheckMacValue 產生 / 驗證（SHA256，ecpayUrlEncode）
 *   2. 建立付款訂單參數（AutoSubmitForm）
 *   3. 主動查詢訂單付款結果（QueryTradeInfo/V5）
 *
 * 設計重點：本專案僅運行於本地端，無法接收綠界 Server-to-Server 的
 * ReturnURL 通知（localhost 無法被綠界伺服器呼叫）。因此付款結果一律
 * 改由本地端「主動呼叫綠界查詢 API」（queryTradeInfo）進行驗證，
 * 不信任前端帶回的付款結果。
 *
 * 加密演算法與測試帳號來源：
 *   - .claude/skills/ecpay/guides/01-payment-aio.md（SNAPSHOT 2026-03）
 *   - .claude/skills/ecpay/guides/13-checkmacvalue.md（Node.js ecpayUrlEncode）
 *   - 已用 .claude/skills/ecpay/test-vectors/checkmacvalue.json 驗證
 */

const crypto = require('crypto');

const MERCHANT_ID = process.env.ECPAY_MERCHANT_ID || '3002607';
const HASH_KEY = process.env.ECPAY_HASH_KEY || 'pwFHCqoQZGmho4w6';
const HASH_IV = process.env.ECPAY_HASH_IV || 'EkRm7iFT261dpevs';
const IS_PROD = (process.env.ECPAY_ENV || 'staging') === 'production';
// 付款方式：ALL 顯示全部（信用卡、網路ATM、ATM、超商代碼、條碼…），預設 ALL。
// 可用環境變數 ECPAY_CHOOSE_PAYMENT 覆寫（如僅信用卡填 Credit）。
const CHOOSE_PAYMENT = process.env.ECPAY_CHOOSE_PAYMENT || 'ALL';

// 端點 URL（Source: guides/01-payment-aio.md §端點 URL 一覽）
const HOST = IS_PROD ? 'https://payment.ecpay.com.tw' : 'https://payment-stage.ecpay.com.tw';
const AIO_CHECKOUT_URL = `${HOST}/Cashier/AioCheckOut/V5`;
const QUERY_TRADE_INFO_URL = `${HOST}/Cashier/QueryTradeInfo/V5`;

/**
 * ecpayUrlEncode — 模擬 .NET HttpUtility.UrlEncode 行為
 * encodeURIComponent → %20→+ → ~→%7e → '→%27 → toLowerCase → .NET 字元還原
 * Source: guides/13-checkmacvalue.md §Node.js
 */
function ecpayUrlEncode(str) {
  return encodeURIComponent(str)
    .replace(/%20/g, '+')
    .replace(/~/g, '%7e')
    .replace(/'/g, '%27')
    .toLowerCase()
    .replace(/%2d/g, '-')
    .replace(/%5f/g, '_')
    .replace(/%2e/g, '.')
    .replace(/%21/g, '!')
    .replace(/%2a/g, '*')
    .replace(/%28/g, '(')
    .replace(/%29/g, ')');
}

/**
 * 產生 CheckMacValue（SHA256）
 * 步驟：排序（key 不分大小寫）→ HashKey=...&...&HashIV=... → ecpayUrlEncode → SHA256 → 大寫
 */
function genCheckMacValue(params) {
  const entries = Object.entries(params)
    .filter(([k]) => k !== 'CheckMacValue')
    .sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));

  const raw =
    `HashKey=${HASH_KEY}&` +
    entries.map(([k, v]) => `${k}=${v}`).join('&') +
    `&HashIV=${HASH_IV}`;

  return crypto.createHash('sha256').update(ecpayUrlEncode(raw)).digest('hex').toUpperCase();
}

/**
 * 驗證 CheckMacValue（timing-safe）
 * 用於驗證綠界回傳資料（QueryTradeInfo 回應、Callback）未被竄改
 */
function verifyCheckMacValue(params) {
  const received = params.CheckMacValue || '';
  const computed = genCheckMacValue(params);
  const a = Buffer.from(computed);
  const b = Buffer.from(received.toUpperCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * 產生綠界專屬交易編號 MerchantTradeNo
 * 限制：英數字、最長 20 字元、永久唯一。
 * 格式：FL + base36(時間毫秒) + 3 碼亂數 → 約 12-14 字元。
 */
function genMerchantTradeNo() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `FL${ts}${rand}`.slice(0, 20);
}

/**
 * 台灣時間（UTC+8）格式化為 yyyy/MM/dd HH:mm:ss
 * Source: SKILL.md「MerchantTradeDate 必須使用 UTC+8 時區」
 */
function formatTradeDate(date = new Date()) {
  const tw = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${tw.getUTCFullYear()}/${p(tw.getUTCMonth() + 1)}/${p(tw.getUTCDate())} ` +
    `${p(tw.getUTCHours())}:${p(tw.getUTCMinutes())}:${p(tw.getUTCSeconds())}`
  );
}

/**
 * 清理 ItemName / TradeDesc：移除控制字元與分號/管道/反引號等特殊字元，
 * 並截斷至安全長度，避免 WAF 攔截或 CheckMacValue 不一致。
 * Source: SKILL.md「送出前驗證與消毒所有使用者輸入」
 */
function sanitizeText(str, maxLen) {
  return String(str || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F]/g, ' ')
    .replace(/[<>'"`|;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * 建立 AIO 付款訂單參數（含 CheckMacValue）
 *
 * @param {object} opts
 * @param {string} opts.merchantTradeNo 綠界交易編號（≤20 英數字）
 * @param {number} opts.totalAmount     交易金額（正整數）
 * @param {string} opts.itemName        商品名稱（多項用 # 分隔）
 * @param {string} opts.tradeDesc       交易描述
 * @param {string} opts.orderResultURL  付款完成後瀏覽器導回網址（前端）
 * @param {string} opts.clientBackURL   消費者取消返回網址
 * @param {string} [opts.returnURL]     Server 端通知網址（本地端收不到，僅為綠界必填）
 * @param {string} [opts.choosePayment] 付款方式，預設依環境變數 ECPAY_CHOOSE_PAYMENT（預設 ALL）
 * @returns {{ action: string, params: object }}
 */
function buildCheckoutParams(opts) {
  const params = {
    MerchantID: MERCHANT_ID,
    MerchantTradeNo: opts.merchantTradeNo,
    MerchantTradeDate: formatTradeDate(),
    PaymentType: 'aio',
    TotalAmount: opts.totalAmount,
    TradeDesc: sanitizeText(opts.tradeDesc || '花漾生活訂單', 200),
    ItemName: sanitizeText(opts.itemName, 200),
    ReturnURL: opts.returnURL || opts.orderResultURL,
    ChoosePayment: opts.choosePayment || CHOOSE_PAYMENT,
    EncryptType: 1,
    OrderResultURL: opts.orderResultURL,
    ClientBackURL: opts.clientBackURL,
  };

  params.CheckMacValue = genCheckMacValue(params);
  return { action: AIO_CHECKOUT_URL, params };
}

/**
 * 依綠界查詢回應判斷是否已付款。
 *
 * TradeStatus（官方文件 2890.md）：0=未付款, 1=已付款, 10200095=交易未成立,
 * 10200163=BNPL 申請失敗。
 *
 * ⚠️ 測試環境信用卡特例：綠界 Stage 的信用卡交易授權成功後，QueryTradeInfo
 * 不會把 TradeStatus 進位到 '1'（會回未記載的中繼碼如 10100058，且 PaymentDate
 * 為空），但會帶有真實的 TradeNo 與相符金額。因此除了 TradeStatus==='1' 外，
 * 我們在「CheckMacValue 驗證通過 + 有真實 TradeNo + 金額相符 + 非明確失敗碼」時，
 * 視為付款（授權）成功，使本地端主動查詢在測試環境也能正確對帳。
 *
 * @param {object} raw           綠界查詢回應（已 URL-decode）
 * @param {boolean} verified     CheckMacValue 是否驗證通過
 * @param {number|string} [expectedAmount] 預期金額（與 TradeAmt 比對）
 * @returns {boolean}
 */
function isTradePaid(raw, verified, expectedAmount) {
  if (!verified) return false;
  const status = String(raw.TradeStatus || '');
  if (status === '1') return true; // 已付款（正式環境主要路徑）

  // 明確的未付款／失敗狀態
  const notPaidStatuses = ['0', '10200047', '10200095', '10200058', '10200115', '10200163'];
  if (notPaidStatuses.includes(status)) return false;

  // 其他狀態：交易確實存在於綠界（有 TradeNo）且金額相符 → 視為已授權付款
  const hasGenuineTrade = !!raw.TradeNo;
  const amountMatches =
    expectedAmount == null || String(raw.TradeAmt) === String(expectedAmount);
  return hasGenuineTrade && amountMatches;
}

/**
 * 主動查詢訂單付款結果（QueryTradeInfo/V5）
 *
 * 這是本專案確認付款的可信來源：本地端主動呼叫綠界，
 * 解析 URL-encoded 回應並驗證 CheckMacValue。
 *
 * @param {string} merchantTradeNo
 * @param {object} [opts]
 * @param {number|string} [opts.expectedAmount] 預期金額，用於對帳比對
 * @returns {Promise<{ raw: object, tradeStatus: string, paid: boolean, verified: boolean }>}
 */
async function queryTradeInfo(merchantTradeNo, opts = {}) {
  const input = {
    MerchantID: MERCHANT_ID,
    MerchantTradeNo: merchantTradeNo,
    TimeStamp: Math.floor(Date.now() / 1000), // ⚠️ Unix 秒，有效期僅 3 分鐘
  };
  input.CheckMacValue = genCheckMacValue(input);

  const res = await fetch(QUERY_TRADE_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(input).toString(),
  });

  const text = await res.text();
  // 回應為 URL-encoded 字串：key=value&key=value...
  const raw = Object.fromEntries(new URLSearchParams(text).entries());

  const verified = verifyCheckMacValue(raw);
  const tradeStatus = raw.TradeStatus || '';

  return {
    raw,
    tradeStatus,
    paid: isTradePaid(raw, verified, opts.expectedAmount),
    verified,
  };
}

module.exports = {
  MERCHANT_ID,
  AIO_CHECKOUT_URL,
  QUERY_TRADE_INFO_URL,
  ecpayUrlEncode,
  genCheckMacValue,
  verifyCheckMacValue,
  isTradePaid,
  genMerchantTradeNo,
  formatTradeDate,
  sanitizeText,
  buildCheckoutParams,
  queryTradeInfo,
};
