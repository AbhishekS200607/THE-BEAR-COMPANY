import { API_V1 } from '../config/api.js';
import { getAllActiveProducts, invalidateProductCaches } from './productService.js';
import { authFetch, hasAuth } from './accountService.js';

/**
 * Resolves live availability status for every item in the cart.
 * Returns { ok: boolean, items: Array<{ item, status, badge, reason, available, maxQty, productSlug, variantId }>, availableItems, unavailableItems }
 */
export async function refreshCartAvailability(cart = []) {
  if (!Array.isArray(cart) || cart.length === 0) {
    return { ok: true, items: [], availableItems: [], unavailableItems: [] };
  }

  try {
    invalidateProductCaches();
    const products = await getAllActiveProducts();
    if (!Array.isArray(products)) {
      return { ok: false, items: [], availableItems: [], unavailableItems: [] };
    }

    const byId = new Map(products.map((p) => [p.id, p]));
    const bySlug = new Map(products.map((p) => [p.slug, p]));

    const evaluated = cart.map((item) => {
      const product = byId.get(item.id) || (item.slug ? bySlug.get(item.slug) : null);
      if (!product) {
        return {
          item,
          status: 'unavailable',
          badge: 'Unavailable',
          reason: 'This product is no longer available.',
          available: false,
          maxQty: 0,
          productSlug: item.slug || item.id,
          variantId: item.variantId || null,
        };
      }

      const variants = Array.isArray(product.variants) ? product.variants : [];
      const targetColour = String(item.colour || '').trim().toLowerCase();
      const targetSize = String(item.size || '').trim().toLowerCase();

      const variant =
        (item.variantId && variants.find((v) => v.variantId === item.variantId || v.id === item.variantId)) ||
        variants.find((v) => {
          const vSize = String(v.size || '').trim().toLowerCase();
          const vCol = String(v.colour || v.colour_name || '').trim().toLowerCase();
          return vSize === targetSize && (!vCol || !targetColour || targetColour === 'standard' || vCol === targetColour);
        });

      const resolvedVariantId = variant?.variantId || variant?.id || item.variantId || null;
      const mode = product.sellingMode || 'regular';

      if (mode === 'coming_soon' || product.isComingSoon) {
        return {
          item,
          status: 'coming_soon',
          badge: 'Coming Soon',
          reason: 'Coming Soon — not yet open for orders.',
          available: false,
          maxQty: 0,
          productSlug: product.slug || product.id,
          variantId: resolvedVariantId,
        };
      }

      if (mode === 'stockout') {
        return {
          item,
          status: 'out_of_stock',
          badge: 'Out of stock',
          reason: 'Currently out of stock.',
          available: false,
          maxQty: 0,
          productSlug: product.slug || product.id,
          variantId: resolvedVariantId,
        };
      }

      if (!variant) {
        return {
          item,
          status: 'unavailable',
          badge: 'Unavailable',
          reason: `${item.colour} / Size ${item.size} is no longer available.`,
          available: false,
          maxQty: 0,
          productSlug: product.slug || product.id,
          variantId: resolvedVariantId,
        };
      }

      if (mode === 'preorder' || product.isPreorder) {
        const closingPassed = product.preorderClosingDate && new Date(product.preorderClosingDate) < new Date(new Date().toISOString().slice(0, 10));
        const limit = variant.preorderLimit;
        const reserved = Number(variant.preorderReserved || 0);
        const remaining = limit === null || limit === undefined ? 99 : Math.max(0, Number(limit) - reserved);
        const open = Boolean(variant.preorderEnabled !== false) && !closingPassed && remaining >= (item.quantity || 1);

        if (!open) {
          return {
            item,
            status: 'preorder_closed',
            badge: 'Preorder Closed',
            reason: 'Preorder is closed or capacity reached for this variant.',
            available: false,
            maxQty: 0,
            productSlug: product.slug || product.id,
            variantId: resolvedVariantId,
          };
        }

        return {
          item,
          status: 'preorder_open',
          badge: 'Preorder',
          reason: '',
          available: true,
          maxQty: remaining,
          productSlug: product.slug || product.id,
          variantId: resolvedVariantId,
        };
      }

      // Regular mode: check sellable physical stock
      const stock = Number(variant.availableStock ?? variant.stock ?? variant.quantityAvailable ?? 0);
      if (stock <= 0 || stock < (item.quantity || 1)) {
        return {
          item,
          status: 'out_of_stock',
          badge: 'Out of stock',
          reason: stock <= 0 ? 'Sold out in this colour & size.' : `Only ${stock} unit(s) left in stock.`,
          available: false,
          maxQty: Math.max(0, stock),
          productSlug: product.slug || product.id,
          variantId: resolvedVariantId,
        };
      }

      return {
        item,
        status: 'in_stock',
        badge: 'In Stock',
        reason: '',
        available: true,
        maxQty: stock,
        productSlug: product.slug || product.id,
        variantId: resolvedVariantId,
      };
    });

    return {
      ok: true,
      items: evaluated,
      availableItems: evaluated.filter((e) => e.available),
      unavailableItems: evaluated.filter((e) => !e.available),
    };
  } catch {
    return { ok: false, items: [], availableItems: [], unavailableItems: [] };
  }
}

export async function fetchMyRestockAlerts() {
  if (!hasAuth()) return new Set();
  try {
    const res = await authFetch(`${API_V1}/customer/restock-alerts`);
    if (!res || !res.ok) return new Set();
    const json = await res.json();
    if (!json.success || !Array.isArray(json.data)) return new Set();
    return new Set(json.data.map((a) => a.variant_id));
  } catch {
    return new Set();
  }
}

export async function enableRestockAlert(variantId) {
  if (!hasAuth()) {
    const err = new Error('AUTH_REQUIRED');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  const res = await authFetch(`${API_V1}/customer/restock-alerts`, {
    method: 'POST',
    body: JSON.stringify({ variantId }),
  });
  const json = await res?.json().catch(() => ({}));
  if (!res || !res.ok || !json?.success) {
    throw new Error(json?.error?.message || 'Could not enable restock notification.');
  }
  return json.data;
}

export async function disableRestockAlert(variantId) {
  if (!hasAuth()) {
    const err = new Error('AUTH_REQUIRED');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  const res = await authFetch(`${API_V1}/customer/restock-alerts/${encodeURIComponent(variantId)}`, {
    method: 'DELETE',
  });
  const json = await res?.json().catch(() => ({}));
  if (!res || !res.ok || !json?.success) {
    throw new Error(json?.error?.message || 'Could not turn off restock notification.');
  }
  return json.data;
}
