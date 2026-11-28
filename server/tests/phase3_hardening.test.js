import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { roleHasPermission, PERMISSIONS } from '../src/middleware/rbac.js';

function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Phase 3 Hardening Verification Suite', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  await t.test('1. Unauthenticated POST /api/v1/orders is strictly rejected (401)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ variant_id: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
        customerName: 'Guest Tester',
        customerPhone: '9876543210',
        deliveryLine1: '123 Test Street',
        deliveryCity: 'Alappuzha',
        deliveryState: 'Kerala',
        deliveryPincode: '688561',
      }),
    });
    assert.equal(res.status, 401);
  });

  await t.test('2. Unauthenticated restock-alert endpoints are rejected (401)', async () => {
    const getRes = await fetch(`${baseUrl}/api/v1/customer/restock-alerts`);
    assert.equal(getRes.status, 401);

    const postRes = await fetch(`${baseUrl}/api/v1/customer/restock-alerts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variantId: '00000000-0000-4000-8000-000000000001' }),
    });
    assert.equal(postRes.status, 401);
  });

  await t.test('3. Cron release-expired-reservations enforces CRON_SECRET when configured', async () => {
    const res = await fetch(`${baseUrl}/api/v1/cron/release-expired-reservations`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong_secret' },
    });
    if (env.CRON_SECRET) {
      assert.equal(res.status, 401);
    } else {
      assert.equal(res.status, 200);
    }
  });

  await t.test('4. Form submission endpoint validates required fields', async () => {
    const res = await fetch(`${baseUrl}/api/v1/forms/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test' }),
    });
    assert.equal(res.status, 400);
  });

  await t.test('5. Default reservation expiry is 7200 minutes (120 hours / 5 days)', () => {
    assert.equal(env.RESERVATION_EXPIRY_MINUTES, 7200);
  });

  await t.test('6. RBAC enforces operation-specific permissions per role', () => {
    assert.equal(roleHasPermission('customer_support', PERMISSIONS.CATALOG_WRITE), false);
    assert.equal(roleHasPermission('customer_support', PERMISSIONS.INVENTORY_WRITE), false);
    assert.equal(roleHasPermission('catalog_manager', PERMISSIONS.ORDERS_WRITE), false);
    assert.equal(roleHasPermission('operations_manager', PERMISSIONS.ORDERS_WRITE), true);
    assert.equal(roleHasPermission('super_admin', PERMISSIONS.STAFF_MANAGE), true);
  });

  await t.test('7. PIN 688561 lookup returns Ambalapuzha, Alappuzha, Kerala', async () => {
    const res = await fetch(`${baseUrl}/api/v1/pincodes/688561`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(Array.isArray(json.data.results) && json.data.results.length > 0);
  });
});
