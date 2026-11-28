import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  generateGuestOrderToken,
  verifyGuestOrderToken,
  generateOrderFingerprint,
} from '../src/utils/crypto.js';
import {
  fetchStoredCoupons,
  fetchStoredPromotions,
  fetchStoredSettings,
} from '../src/services/storePersistence.js';

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/v1` });
    });
  });
}

describe('Launch Readiness Regression Tests', () => {
  test('Guest cancellation token: valid, wrong order, expired, and tampered', () => {
    const orderId = '11111111-1111-4111-8111-111111111111';
    const orderNum = 'BEAR-2026-9001';
    const token = generateGuestOrderToken(orderId, orderNum);

    assert.equal(verifyGuestOrderToken(token, orderId, orderNum).valid, true);
    assert.equal(verifyGuestOrderToken(token, '22222222-2222-4222-8222-222222222222', 'BEAR-2026-9002').valid, false);

    const expired = generateGuestOrderToken(orderId, orderNum, -5000);
    assert.deepEqual(verifyGuestOrderToken(expired, orderId, orderNum), { valid: false, reason: 'expired' });

    const tampered = `${token.slice(0, -4)}ffff`;
    assert.equal(verifyGuestOrderToken(tampered, orderId, orderNum).valid, false);
  });

  test('Order fingerprint differentiates coupon codes to prevent replay tampering', () => {
    const items = [{ variant_id: '00000000-0000-4000-8000-000000000001', quantity: 1 }];
    const details = { fullName: 'Test Athlete', mobile: '9876543210', line1: '100 Main Rd', pincode: '560001' };

    const fpNone = generateOrderFingerprint(items, details, null);
    const fpCoupon = generateOrderFingerprint(items, details, 'BEAR10');
    assert.notEqual(fpNone, fpCoupon);
  });

  test('Guest cancellation endpoint rejects missing or invalid guest token with 403/404', async () => {
    const { server, baseUrl } = await startServer();
    try {
      // Missing token against non-existent/existing order must not succeed
      const res = await fetch(`${baseUrl}/orders/BEAR-2026-0000/request-cancellation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Changed my mind' }),
      });
      assert.ok([403, 404].includes(res.status), `Expected 403 or 404, got ${res.status}`);
    } finally {
      server.close();
    }
  });

  test('Supabase persistence reads coupons, promotions, and settings cleanly', async () => {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;
    const [coupons, promos, settings] = await Promise.all([
      fetchStoredCoupons(),
      fetchStoredPromotions(),
      fetchStoredSettings(),
    ]);
    assert.ok(Array.isArray(coupons));
    assert.ok(promos && typeof promos === 'object');
    assert.ok(settings && typeof settings === 'object');
  });
});
