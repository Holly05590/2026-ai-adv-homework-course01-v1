const express = require('express');
const db = require('../database');
const authMiddleware = require('../middleware/authMiddleware');
const ecpay = require('../services/ecpay');

const router = express.Router();

const BASE_URL = process.env.BASE_URL || 'http://localhost:3001';

/**
 * 將綠界查詢結果套用到訂單（idempotent，以訂單為 key）。
 * 僅當訂單仍為 pending 時才更新，避免重複入帳。
 * @returns {object} 更新後（或原本）的訂單
 */
function applyQueryResult(order, queryResult) {
  if (order.status !== 'pending') return order;

  if (queryResult.paid) {
    db.prepare(
      `UPDATE orders
       SET status = 'paid', ecpay_trade_no = ?, payment_type = ?, paid_at = ?
       WHERE id = ? AND status = 'pending'`
    ).run(
      queryResult.raw.TradeNo || null,
      queryResult.raw.PaymentType || null,
      queryResult.raw.PaymentDate || null,
      order.id
    );
  }
  // 未付款（TradeStatus=0）：維持 pending 讓使用者可重試；
  // 交易未成立（10200095）也維持 pending。
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
}

/**
 * @openapi
 * /api/payments/ecpay/checkout/{orderId}:
 *   post:
 *     summary: 建立綠界 AIO 付款（回傳自動送出表單所需參數）
 *     description: 回傳 action URL 與含 CheckMacValue 的參數，前端據此組成 form 並 POST 至綠界付款頁。
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 成功，回傳綠界付款參數
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     action:
 *                       type: string
 *                     params:
 *                       type: object
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 訂單狀態不是 pending
 *       404:
 *         description: 訂單不存在
 */
router.post('/checkout/:orderId', authMiddleware, (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.orderId, req.user.userId);

  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }
  if (order.status !== 'pending') {
    return res.status(400).json({
      data: null,
      error: 'INVALID_STATUS',
      message: '訂單狀態不是 pending，無法付款',
    });
  }

  const items = db
    .prepare('SELECT product_name, quantity FROM order_items WHERE order_id = ?')
    .all(order.id);
  const itemName = items.map((i) => `${i.product_name} x${i.quantity}`).join('#') || '花漾生活商品';

  // 每次結帳都產生新的 MerchantTradeNo（綠界要求永久唯一）
  const merchantTradeNo = ecpay.genMerchantTradeNo();
  db.prepare('UPDATE orders SET merchant_trade_no = ? WHERE id = ?').run(merchantTradeNo, order.id);

  const { action, params } = ecpay.buildCheckoutParams({
    merchantTradeNo,
    totalAmount: order.total_amount,
    itemName,
    tradeDesc: `花漾生活訂單 ${order.order_no}`,
    // OrderResultURL：付款完成後綠界以 Form POST 把瀏覽器導回本地端（localhost 瀏覽器可達）
    orderResultURL: `${BASE_URL}/api/payments/ecpay/result`,
    // ReturnURL：綠界 Server-to-Server 通知。本地端收不到，僅為綠界必填欄位。
    returnURL: `${BASE_URL}/api/payments/ecpay/notify`,
    // ClientBackURL：消費者在綠界頁面按返回時導回訂單頁
    clientBackURL: `${BASE_URL}/orders/${order.id}?payment=cancel`,
  });

  res.json({ data: { action, params }, error: null, message: '成功' });
});

/**
 * 綠界付款完成導回（OrderResultURL）— Form POST，無 JWT。
 *
 * ⚠️ 不信任此處帶回的付款結果欄位；一律由本地端「主動查詢綠界」確認，
 * 再更新訂單狀態，最後將瀏覽器導向訂單詳情頁。
 */
router.post('/result', async (req, res) => {
  const merchantTradeNo = req.body.MerchantTradeNo;
  const order = merchantTradeNo
    ? db.prepare('SELECT * FROM orders WHERE merchant_trade_no = ?').get(merchantTradeNo)
    : null;

  if (!order) {
    return res.redirect('/orders?payment=failed');
  }

  let paymentParam = 'failed';
  try {
    const result = await ecpay.queryTradeInfo(merchantTradeNo, {
      expectedAmount: order.total_amount,
    });
    console.log(
      `[ECPay] /result 主動查詢 ${merchantTradeNo} → TradeStatus=${result.tradeStatus} verified=${result.verified} paid=${result.paid}`
    );
    const updated = applyQueryResult(order, result);
    paymentParam = updated.status === 'paid' ? 'success' : 'failed';
  } catch (err) {
    console.error('[ECPay] 主動查詢失敗:', err.message);
  }

  res.redirect(`/orders/${order.id}?payment=${paymentParam}`);
});

/**
 * ReturnURL（Server-to-Server）佔位端點。
 * 本地端無法被綠界伺服器呼叫，但綠界要求必填；若日後透過 tunnel 對外，
 * 此端點同樣以主動查詢確認後回應 1|OK。
 */
router.post('/notify', async (req, res) => {
  try {
    const merchantTradeNo = req.body.MerchantTradeNo;
    if (merchantTradeNo) {
      const order = db
        .prepare('SELECT * FROM orders WHERE merchant_trade_no = ?')
        .get(merchantTradeNo);
      if (order) {
        const result = await ecpay.queryTradeInfo(merchantTradeNo, {
          expectedAmount: order.total_amount,
        });
        applyQueryResult(order, result);
      }
    }
  } catch (err) {
    console.error('[ECPay] notify 處理失敗:', err.message);
  }
  // 無論如何都回應 1|OK，避免綠界重送
  res.type('text').send('1|OK');
});

/**
 * @openapi
 * /api/payments/ecpay/verify/{orderId}:
 *   post:
 *     summary: 主動查詢綠界並更新訂單付款狀態
 *     description: 本地端主動呼叫綠界 QueryTradeInfo 驗證付款結果，更新並回傳訂單。作為付款結果確認的可信來源。
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 查詢完成，回傳最新訂單
 *       400:
 *         description: 訂單尚未建立綠界交易
 *       404:
 *         description: 訂單不存在
 *       502:
 *         description: 查詢綠界失敗
 */
router.post('/verify/:orderId', authMiddleware, async (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.orderId, req.user.userId);

  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }
  if (!order.merchant_trade_no) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: '此訂單尚未發起綠界付款',
    });
  }

  try {
    const result = await ecpay.queryTradeInfo(order.merchant_trade_no, {
      expectedAmount: order.total_amount,
    });

    if (!result.verified && Object.keys(result.raw).length > 0) {
      console.error('[ECPay] QueryTradeInfo CheckMacValue 驗證失敗');
    }

    const updated = applyQueryResult(order, result);
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(updated.id);

    res.json({
      data: { ...updated, items, trade_status: result.tradeStatus, paid: result.paid },
      error: null,
      message: result.paid ? '付款成功' : '尚未收到付款',
    });
  } catch (err) {
    console.error('[ECPay] verify 查詢失敗:', err.message);
    res.status(502).json({
      data: null,
      error: 'ECPAY_QUERY_FAILED',
      message: '查詢綠界付款結果失敗，請稍後再試',
    });
  }
});

module.exports = router;
