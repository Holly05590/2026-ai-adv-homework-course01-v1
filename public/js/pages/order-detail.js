const { createApp, ref, onMounted } = Vue;

createApp({
  setup() {
    if (!Auth.requireAuth()) return {};

    const el = document.getElementById('app');
    const orderId = el.dataset.orderId;
    const paymentResult = ref(el.dataset.paymentResult || null);

    const order = ref(null);
    const loading = ref(true);
    const paying = ref(false);
    const verifying = ref(false);

    const statusMap = {
      pending: { label: '待付款', cls: 'bg-apricot/20 text-apricot' },
      paid: { label: '已付款', cls: 'bg-sage/20 text-sage' },
      failed: { label: '付款失敗', cls: 'bg-red-100 text-red-600' },
    };

    const paymentMessages = {
      success: { text: '付款成功！感謝您的購買。', cls: 'bg-sage/10 text-sage border border-sage/20' },
      failed: { text: '尚未收到付款，若已完成請點「確認付款結果」。', cls: 'bg-red-50 text-red-600 border border-red-100' },
      cancel: { text: '付款已取消。', cls: 'bg-apricot/10 text-apricot border border-apricot/20' },
    };

    // 取得綠界付款參數，動態組成 form 並 POST 至綠界付款頁（整頁跳轉）
    async function payWithEcpay() {
      if (!order.value || paying.value) return;
      paying.value = true;
      try {
        const res = await apiFetch('/api/payments/ecpay/checkout/' + order.value.id, {
          method: 'POST',
        });
        const { action, params } = res.data;

        const form = document.createElement('form');
        form.method = 'POST';
        form.action = action;
        form.style.display = 'none';
        Object.entries(params).forEach(function ([key, value]) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = key;
          input.value = value;
          form.appendChild(input);
        });
        document.body.appendChild(form);
        form.submit();
      } catch (err) {
        Notification.show(err?.data?.message || '無法前往綠界付款', 'error');
        paying.value = false;
      }
    }

    // 本地端主動查詢綠界，確認付款結果
    async function verifyPayment() {
      if (!order.value || verifying.value) return;
      verifying.value = true;
      try {
        const res = await apiFetch('/api/payments/ecpay/verify/' + order.value.id, {
          method: 'POST',
        });
        order.value = res.data;
        if (res.data.status === 'paid') {
          paymentResult.value = 'success';
          Notification.show('付款成功！', 'success');
        } else {
          Notification.show('尚未收到付款，請確認是否已完成繳費', 'info');
        }
      } catch (e) {
        Notification.show(e?.data?.message || '查詢付款結果失敗', 'error');
      } finally {
        verifying.value = false;
      }
    }

    onMounted(async function () {
      try {
        const res = await apiFetch('/api/orders/' + orderId);
        order.value = res.data;
        // 從綠界導回（?payment=success）但訂單仍為 pending 時，主動查詢對帳
        if (paymentResult.value === 'success' && order.value.status === 'pending') {
          await verifyPayment();
        }
      } catch (e) {
        Notification.show('載入訂單失敗', 'error');
      } finally {
        loading.value = false;
      }
    });

    return {
      order, loading, paying, verifying, paymentResult,
      statusMap, paymentMessages, payWithEcpay, verifyPayment,
    };
  },
}).mount('#app');
