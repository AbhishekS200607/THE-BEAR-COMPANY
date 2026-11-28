import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { supabaseAdmin } from '../src/config/supabase.js';

let server;
let baseUrl;
let adminToken;
let createdProductId = null;
let createdProductSlug = null;

async function getAdminToken() {
  const { data: adminProfile } = await supabaseAdmin
    .from('profiles')
    .select('id, email, role')
    .in('role', ['admin', 'super_admin'])
    .limit(1)
    .maybeSingle();

  if (!adminProfile) throw new Error('No admin profile found for test');

  const email = adminProfile.email || 'test-admin-e2e@bear.local';
  // Use Supabase admin generateLink + verifyOtp or signInWithPassword?
  // Better: create a short-lived test admin user or sign in via supabaseAdmin.auth.admin.generateLink
  const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new Error(`Could not generate admin magic link: ${linkErr?.message}`);
  }
  const { data: sessionData, error: verifyErr } = await supabaseAdmin.auth.verifyOtp({
    token_hash: linkData.properties.hashed_token,
    type: 'magiclink',
  });
  if (verifyErr || !sessionData?.session?.access_token) {
    throw new Error(`Could not verify admin OTP: ${verifyErr?.message}`);
  }
  return sessionData.session.access_token;
}

test('Selling mode In Stock -> Preorder -> Stockout -> Coming Soon -> Regular E2E', async (t) => {
  const app = createApp();
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;
  adminToken = await getAdminToken();

  try {
    // 1. Create test product with 4 variants x 10 units = 40 physical units, 0 reserved
    const createRes = await fetch(`${baseUrl}/admin/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: `E2E Selling Mode Test Tee ${Date.now()}`,
        mode: 'bear',
        category: 'T-Shirts',
        price: 1299,
        description: 'Automated E2E selling mode verification product',
        colours: ['Black'],
        sizes: ['S', 'M', 'L', 'XL'],
        initialStock: 10,
        sellingMode: 'regular',
        isPublished: true,
      }),
    });
    const createJson = await createRes.json();
    assert.equal(createRes.status, 201, `Create failed: ${JSON.stringify(createJson)}`);
    createdProductId = createJson.data.id;
    createdProductSlug = createJson.data.slug;

    // 2. Capture BEFORE values from list & detail endpoints
    const listBeforeRes = await fetch(`${baseUrl}/products?mode=bear`);
    const detailBeforeRes = await fetch(`${baseUrl}/products/${createdProductSlug}`);
    assert.equal(listBeforeRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
    assert.equal(detailBeforeRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');

    const listBefore = (await listBeforeRes.json()).data.find((p) => p.id === createdProductId);
    const detailBefore = (await detailBeforeRes.json()).data;

    assert.ok(listBefore && detailBefore);
    assert.equal(listBefore.sellingMode, 'regular');
    assert.equal(listBefore.effectiveStatus, 'in_stock');
    assert.equal(detailBefore.sellingMode, 'regular');
    assert.equal(detailBefore.effectiveStatus, 'in_stock');
    assert.equal(detailBefore.variants.length, 4);
    assert.equal(detailBefore.variants.reduce((s, v) => s + v.availableStock, 0), 40);
    assert.ok(detailBefore.variants.every((v) => v.available === true));

    // 3a. Reject moving to Preorder when 0 variants are enabled
    const zeroVarRes = await fetch(`${baseUrl}/admin/products/${createdProductId}/selling-mode`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        sellingMode: 'preorder',
        variantSettings: detailBefore.variants.map((v) => ({
          variantId: v.variantId,
          preorderEnabled: false,
        })),
      }),
    });
    assert.equal(zeroVarRes.status, 400);

    // 3b. Move In Stock -> Preorder with S and M enabled, L and XL disabled
    const movePreRes = await fetch(`${baseUrl}/admin/products/${createdProductId}/selling-mode`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        sellingMode: 'preorder',
        preorderDispatchWindow: 'Dispatches in 10 days',
        variantSettings: detailBefore.variants.map((v) => ({
          variantId: v.variantId,
          preorderEnabled: v.size === 'S' || v.size === 'M',
          preorderLimit: null,
        })),
      }),
    });
    const movePreJson = await movePreRes.json();
    assert.equal(movePreRes.status, 200, `Move preorder failed: ${JSON.stringify(movePreJson)}`);
    assert.equal(movePreJson.data.effectiveTab, 'preorder');

    // 4. Capture AFTER values from list & detail endpoints — must agree
    const listAfterPre = (await (await fetch(`${baseUrl}/products?mode=bear`)).json()).data.find((p) => p.id === createdProductId);
    const detailAfterPre = (await (await fetch(`${baseUrl}/products/${createdProductSlug}`)).json()).data;

    for (const view of [listAfterPre, detailAfterPre]) {
      assert.equal(view.sellingMode, 'preorder');
      assert.equal(view.effectiveStatus, 'preorder');
      assert.equal(view.isPreorder, true);
      assert.equal(view.isStockout, false);
      assert.equal(view.variants.reduce((s, v) => s + v.availableStock, 0), 40, '40 physical units preserved');
      const vS = view.variants.find((v) => v.size === 'S');
      const vM = view.variants.find((v) => v.size === 'M');
      const vL = view.variants.find((v) => v.size === 'L');
      const vXL = view.variants.find((v) => v.size === 'XL');
      assert.equal(vS.available, true);
      assert.equal(vM.available, true);
      assert.equal(vL.available, false);
      assert.equal(vXL.available, false);
    }

    // 5. Bulk move to Stockout — blocks orders even with 40 physical units
    const bulkStockoutRes = await fetch(`${baseUrl}/admin/products/bulk-selling-mode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ productIds: [createdProductId], sellingMode: 'stockout' }),
    });
    assert.equal(bulkStockoutRes.status, 200);

    const detailStockout = (await (await fetch(`${baseUrl}/products/${createdProductSlug}`)).json()).data;
    assert.equal(detailStockout.effectiveStatus, 'stockout');
    assert.equal(detailStockout.isStockout, true);
    assert.ok(detailStockout.variants.every((v) => v.available === false));

    const blockedOrderRes = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `e2e-blk-${Date.now()}` },
      body: JSON.stringify({
        items: [{ variant_id: detailStockout.variants[0].variantId, quantity: 1 }],
        customerName: 'Test Buyer',
        customerPhone: '9876543210',
        deliveryLine1: '123 Test St',
        deliveryCity: 'Alappuzha',
        deliveryState: 'Kerala',
        deliveryPincode: '688561',
      }),
    });
    assert.equal(blockedOrderRes.status, 409);

    // 6. Product editor -> Coming Soon -> blocks orders
    const editCsRes = await fetch(`${baseUrl}/admin/products/${createdProductId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ sellingMode: 'coming_soon', comingSoonLaunchDate: '2026-12-15' }),
    });
    assert.equal(editCsRes.status, 200);
    const detailCs = (await (await fetch(`${baseUrl}/products/${createdProductSlug}`)).json()).data;
    assert.equal(detailCs.effectiveStatus, 'coming_soon');
    assert.equal(detailCs.isComingSoon, true);
    assert.ok(detailCs.variants.every((v) => v.available === false));

    // 7. Move back to Regular Sale -> restores In Stock with 40 physical units
    const backRegRes = await fetch(`${baseUrl}/admin/products/${createdProductId}/selling-mode`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ sellingMode: 'regular' }),
    });
    assert.equal(backRegRes.status, 200);
    const detailReg = (await (await fetch(`${baseUrl}/products/${createdProductSlug}`)).json()).data;
    assert.equal(detailReg.effectiveStatus, 'in_stock');
    assert.equal(detailReg.variants.reduce((s, v) => s + v.availableStock, 0), 40);
    assert.ok(detailReg.variants.every((v) => v.available === true));
  } finally {
    if (createdProductId) {
      await supabaseAdmin.from('products').delete().eq('id', createdProductId);
    }
    server?.close();
  }
});
