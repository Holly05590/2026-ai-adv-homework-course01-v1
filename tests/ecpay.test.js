const { app, request, registerUser } = require('./setup');
const ecpay = require('../src/services/ecpay');
const vectors = require('../.claude/skills/ecpay/test-vectors/checkmacvalue.json').vectors;

describe('ECPay service', () => {
  it('CheckMacValue 通過官方 SHA256 測試向量', () => {
    const v = vectors.find((x) => x.name === 'SHA256 基本測試（AIO 金流）');
    expect(ecpay.genCheckMacValue(v.params)).toBe(v.expected);
  });

  it('verifyCheckMacValue 對正確檢查碼回傳 true、竄改後回傳 false', () => {
    const v = vectors.find((x) => x.name === 'Callback 驗證測試（模擬收到付款通知）');
    const ok = { ...v.params, CheckMacValue: v.expected };
    expect(ecpay.verifyCheckMacValue(ok)).toBe(true);

    const tampered = { ...ok, TradeAmt: '999' };
    expect(ecpay.verifyCheckMacValue(tampered)).toBe(false);
  });

  it('genMerchantTradeNo 為英數字且不超過 20 字元', () => {
    const no = ecpay.genMerchantTradeNo();
    expect(no).toMatch(/^[A-Za-z0-9]{1,20}$/);
  });

  describe('isTradePaid 付款判斷', () => {
    it('TradeStatus=1 視為已付款', () => {
      expect(ecpay.isTradePaid({ TradeStatus: '1', TradeNo: 'X', TradeAmt: '100' }, true, 100)).toBe(true);
    });
    it('CheckMacValue 未驗證一律 false', () => {
      expect(ecpay.isTradePaid({ TradeStatus: '1', TradeNo: 'X', TradeAmt: '100' }, false, 100)).toBe(false);
    });
    it('未付款/失敗狀態為 false', () => {
      for (const s of ['0', '10200047', '10200095', '10200058', '10200115']) {
        expect(ecpay.isTradePaid({ TradeStatus: s, TradeNo: 'X', TradeAmt: '100' }, true, 100)).toBe(false);
      }
    });
    it('測試環境信用卡中繼碼：有真實 TradeNo 且金額相符視為已付款', () => {
      expect(ecpay.isTradePaid({ TradeStatus: '10100058', TradeNo: '2606071200566554', TradeAmt: '980' }, true, 980)).toBe(true);
    });
    it('金額不符視為未付款（防偽）', () => {
      expect(ecpay.isTradePaid({ TradeStatus: '10100058', TradeNo: 'X', TradeAmt: '980' }, true, 99999)).toBe(false);
    });
    it('無 TradeNo 視為未付款', () => {
      expect(ecpay.isTradePaid({ TradeStatus: '10100058', TradeNo: '', TradeAmt: '0' }, true, 980)).toBe(false);
    });
  });

  it('buildCheckoutParams 產生含有效 CheckMacValue 的參數', () => {
    const { action, params } = ecpay.buildCheckoutParams({
      merchantTradeNo: ecpay.genMerchantTradeNo(),
      totalAmount: 100,
      itemName: '測試商品 x1',
      orderResultURL: 'http://localhost:3001/api/payments/ecpay/result',
    });
    expect(action).toContain('/Cashier/AioCheckOut/V5');
    expect(params.CheckMacValue).toBe(ecpay.genCheckMacValue(params));
  });
});

describe('ECPay payment endpoints', () => {
  let userToken;
  let orderId;

  beforeAll(async () => {
    const { token } = await registerUser();
    userToken = token;

    const prodRes = await request(app).get('/api/products');
    const productId = prodRes.body.data.products[0].id;

    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });

    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
      });
    orderId = orderRes.body.data.id;
  });

  it('checkout 回傳綠界付款參數並設定 merchant_trade_no', async () => {
    const res = await request(app)
      .post(`/api/payments/ecpay/checkout/${orderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.error).toBeNull();
    expect(res.body.data.action).toContain('AioCheckOut');
    expect(res.body.data.params).toHaveProperty('CheckMacValue');
    expect(res.body.data.params.MerchantTradeNo).toMatch(/^[A-Za-z0-9]{1,20}$/);
  });

  it('checkout 未登入回傳 401', async () => {
    const res = await request(app).post(`/api/payments/ecpay/checkout/${orderId}`);
    expect(res.status).toBe(401);
  });

  it('checkout 對不存在訂單回傳 404', async () => {
    const res = await request(app)
      .post('/api/payments/ecpay/checkout/non-existent')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(404);
  });

  it('verify 主動查詢付款成功後將訂單更新為 paid', async () => {
    vi.spyOn(ecpay, 'queryTradeInfo').mockResolvedValueOnce({
      raw: { TradeNo: 'EC123456', PaymentType: 'Credit_CreditCard', PaymentDate: '2026/06/07 12:00:00', TradeStatus: '1' },
      tradeStatus: '1',
      paid: true,
      verified: true,
    });

    const res = await request(app)
      .post(`/api/payments/ecpay/verify/${orderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('paid');
    expect(res.body.data.ecpay_trade_no).toBe('EC123456');
    expect(res.body.data.paid).toBe(true);
  });

  it('verify 對未付款訂單維持 pending', async () => {
    // 先建立另一筆訂單
    const prodRes = await request(app).get('/api/products');
    const productId = prodRes.body.data.products[1].id;
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ recipientName: 'A', recipientEmail: 'a@b.com', recipientAddress: 'addr' });
    const pendingOrderId = orderRes.body.data.id;

    // 先發起付款以取得 merchant_trade_no
    await request(app)
      .post(`/api/payments/ecpay/checkout/${pendingOrderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    vi.spyOn(ecpay, 'queryTradeInfo').mockResolvedValueOnce({
      raw: { TradeStatus: '0' },
      tradeStatus: '0',
      paid: false,
      verified: true,
    });

    const res = await request(app)
      .post(`/api/payments/ecpay/verify/${pendingOrderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('pending');
    expect(res.body.data.paid).toBe(false);
  });

  it('verify 對未發起綠界付款的訂單回傳 400', async () => {
    const prodRes = await request(app).get('/api/products');
    const productId = prodRes.body.data.products[2].id;
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ recipientName: 'A', recipientEmail: 'a@b.com', recipientAddress: 'addr' });

    const res = await request(app)
      .post(`/api/payments/ecpay/verify/${orderRes.body.data.id}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it('result 付款失敗（如信用卡被拒）導回 payment=failed 且訂單維持 pending', async () => {
    // 建立訂單並發起綠界付款以取得 MerchantTradeNo
    const prodRes = await request(app).get('/api/products');
    const productId = prodRes.body.data.products[3].id;
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ recipientName: 'A', recipientEmail: 'a@b.com', recipientAddress: 'addr' });
    const failOrderId = orderRes.body.data.id;

    const checkoutRes = await request(app)
      .post(`/api/payments/ecpay/checkout/${failOrderId}`)
      .set('Authorization', `Bearer ${userToken}`);
    const merchantTradeNo = checkoutRes.body.data.params.MerchantTradeNo;

    // 模擬主動查詢綠界：交易未成立（信用卡被拒）
    vi.spyOn(ecpay, 'queryTradeInfo').mockResolvedValueOnce({
      raw: { TradeStatus: '10200095' },
      tradeStatus: '10200095',
      paid: false,
      verified: true,
    });

    // 綠界以 Form POST 導回 OrderResultURL（無需 JWT）
    const res = await request(app)
      .post('/api/payments/ecpay/result')
      .type('form')
      .send({ MerchantTradeNo: merchantTradeNo });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/orders/${failOrderId}?payment=failed`);

    // 綠界路徑付款失敗時訂單維持 pending（可重試），不會轉成 failed
    const orderCheck = await request(app)
      .get(`/api/orders/${failOrderId}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(orderCheck.body.data.status).toBe('pending');
  });

  it('result 查無對應訂單時導回 /orders?payment=failed', async () => {
    const res = await request(app)
      .post('/api/payments/ecpay/result')
      .type('form')
      .send({ MerchantTradeNo: 'NONEXISTENT123' });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/orders?payment=failed');
  });
});
