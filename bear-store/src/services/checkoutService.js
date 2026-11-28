import { validateCheckoutDetails } from '../utils/validation.js';
import { getCart, getCartTotal } from '../state/store.js';
import { get } from '../utils/storage.js';
import { addOrder } from './accountService.js';
import { getCatalogStatus } from './productService.js';
import { API_V1 } from '../config/api.js';

const API_BASE = API_V1;

let orderInProgress = false;

export function validateBag() {
  const cart = getCart();
  return cart.length > 0;
}

export function validateDetails(formData) {
  return validateCheckoutDetails(formData);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_STORAGE_KEY = 'bear_pending_idempotency';

function getStableIdempotencyKey(signatureObj) {
  const sig = JSON.stringify(signatureObj);
  try {
    const raw = sessionStorage.getItem(IDEMPOTENCY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.sig === sig && parsed.key) {
        return parsed.key;
      }
    }
  } catch { /* ignore */ }

  const key = `idemp_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  try {
    sessionStorage.setItem(IDEMPOTENCY_STORAGE_KEY, JSON.stringify({ sig, key }));
  } catch { /* ignore */ }
  return key;
}

function clearStableIdempotencyKey() {
  try {
    sessionStorage.removeItem(IDEMPOTENCY_STORAGE_KEY);
  } catch { /* ignore */ }
}

function matchExactVariant(productData, item) {
  const list = Array.isArray(productData?.variants) && productData.variants.length > 0
    ? productData.variants
    : (Array.isArray(productData?.sizes) ? productData.sizes : []);

  if (list.length === 0) return null;

  const targetSize = String(item.size || '').trim().toLowerCase();
  const targetColour = String(item.colour || '').trim().toLowerCase();
  const hasDistinctColours = list.some((v) => v.colour || v.colour_name || v.color);

  return list.find((v) => {
    const sizeMatch = String(v.size || '').trim().toLowerCase() === targetSize;
    if (!sizeMatch) return false;
    const vColour = String(v.colour || v.colour_name || v.color || '').trim().toLowerCase();
    if (!hasDistinctColours || !vColour || targetColour === 'standard') return true;
    return vColour === targetColour;
  }) || null;
}

/**
 * Resolves and validates real Supabase variantId for an item by exact colour + size
 */
async function resolveCartVariantId(item) {
  if (item.variantId && UUID_REGEX.test(item.variantId)) {
    return item.variantId;
  }
  try {
    const slugCandidates = [item.slug, item.id].filter(Boolean);
    for (const slug of slugCandidates) {
      const res = await fetch(`${API_BASE}/products/${encodeURIComponent(slug)}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.data) {
          const match = matchExactVariant(json.data, item);
          if (match) {
            if (match.available === false) {
              throw new Error(`"${item.name}" (${item.colour || 'Standard'} / ${item.size || 'M'}) is currently unavailable or out of stock. Please remove it or select an available variant.`);
            }
            if (match.variantId) return match.variantId;
          }
        }
      }
    }

    // Fallback: search catalog by name, still requiring exact colour + size match
    if (item.name) {
      const searchRes = await fetch(`${API_BASE}/products?search=${encodeURIComponent(item.name)}`);
      if (searchRes.ok) {
        const searchJson = await searchRes.json();
        const found = (searchJson.data?.products || searchJson.data || []).find(
          (p) => p.name?.toLowerCase() === item.name?.toLowerCase() || p.slug === item.slug
        );
        if (found?.slug) {
          const detailRes = await fetch(`${API_BASE}/products/${encodeURIComponent(found.slug)}`);
          if (detailRes.ok) {
            const detailJson = await detailRes.json();
            if (detailJson.data) {
              const match = matchExactVariant(detailJson.data, item);
              if (match) {
                if (match.available === false) {
                  throw new Error(`"${item.name}" (${item.colour || 'Standard'} / ${item.size || 'M'}) is currently unavailable or out of stock. Please remove it or select an available variant.`);
                }
                if (match.variantId) return match.variantId;
              }
            }
          }
        }
      }
    }
  } catch (err) {
    if (err.message && (err.message.includes('out of stock') || err.message.includes('unavailable'))) throw err;
    console.warn('[BEAR Checkout] Error resolving variant ID from API:', err.message);
  }
  return null;
}

/**
 * Submits an order request to the Express REST API backend with real database persistence
 */
export async function submitOrder(bagData, detailsData, couponCode = null) {
  if (orderInProgress) return null;
  orderInProgress = true;

  try {
    const cart = bagData || getCart();
    const total = getCartTotal();
    const hasPreorderItems = cart.some((item) => Boolean(item.isPreorder));
    const hasRegularItems = cart.some((item) => !item.isPreorder);

    if (hasPreorderItems && hasRegularItems) {
      throw new Error('Regular and preorder items cannot be combined in one order. Please remove one type from your bag first.');
    }

    // Always re-validate every cart item against live product API before placing order
    // (catches Stockout, Coming Soon, or disabled preorder variants even if added earlier)
    for (const item of cart) {
      const liveVariantId = await resolveCartVariantId({ ...item, variantId: null });
      if (!liveVariantId) {
        throw new Error(`Live stock check failed for "${item.name}". Please remove it or try again.`);
      }
      item.variantId = liveVariantId;
    }

    const appliedCoupon = detailsData?.coupon || couponCode || null;
    const normalizedPhone = (detailsData.mobile || '').replace(/[^0-9]/g, '').slice(-10);
    const normalizedPincode = (detailsData.pincode || '').slice(0, 6);

    const idempotencyKey = getStableIdempotencyKey({
      items: cart.map((i) => ({ v: i.variantId, q: Math.min(Math.max(i.quantity || 1, 1), 10) })),
      phone: normalizedPhone,
      pincode: normalizedPincode,
      line1: (detailsData.address || '').trim(),
      coupon: appliedCoupon || '',
    });

    // Prepare payload for backend API
    const apiPayload = {
      items: cart.map((item) => ({
        variant_id: item.variantId,
        quantity: Math.min(Math.max(item.quantity || 1, 1), 10),
      })),
      customerName: detailsData.fullName || 'Guest Customer',
      customerEmail: detailsData.email || detailsData.customerEmail || null,
      customerPhone: normalizedPhone,
      deliveryLine1: detailsData.address || '',
      deliveryLine2: [detailsData.locality, detailsData.district, detailsData.landmark].filter(Boolean).join(', ') || null,
      deliveryCity: detailsData.city || '',
      deliveryState: detailsData.state || '',
      deliveryPincode: normalizedPincode,
      idempotencyKey,
      couponCode: appliedCoupon,
    };

    const session = get('bear_auth_session');
    const headers = {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    };
    if (session?.access_token) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    }

    const res = await fetch(`${API_BASE}/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify(apiPayload),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !json.data) {
      const errMsg = json.error?.message || json.message || `Order placement failed (HTTP ${res.status})`;
      throw new Error(errMsg);
    }

    clearStableIdempotencyKey();

    const serverOrder = json.data?.order || json.data;
    const whatsappHandoff = json.data?.whatsappHandoff || serverOrder?.whatsappHandoff || null;
    const orderNumber = serverOrder.orderNumber || serverOrder.order_number || `BEAR-${Date.now().toString().slice(-8)}`;
    const reservationExpiresAt = serverOrder.reservationExpiresAt || serverOrder.reservation_expires_at || new Date(Date.now() + 30 * 60 * 1000).toISOString();

    const isPreorderOrder = Boolean(
      serverOrder.orderType === 'preorder' || serverOrder.isPreorder || hasPreorderItems
    );
    const dispatchWindow =
      cart.find((i) => i.preorderDispatchWindow)?.preorderDispatchWindow ||
      'Dispatch timing will be confirmed on WhatsApp.';

    const newOrder = {
      success: true,
      orderNumber,
      id: orderNumber,
      backendId: serverOrder.id,
      guestActionToken: serverOrder.guestActionToken || null,
      reservationExpiresAt,
      orderType: serverOrder.orderType || (isPreorderOrder ? 'preorder' : 'regular'),
      isPreorder: isPreorderOrder,
      estimatedDelivery: isPreorderOrder ? dispatchWindow : 'Confirmed on WhatsApp',
      items: cart,
      subtotal: typeof serverOrder.subtotal === 'number' ? serverOrder.subtotal : total,
      discount: typeof serverOrder.discount === 'number' ? serverOrder.discount : 0,
      total: typeof serverOrder.total === 'number'
        ? serverOrder.total
        : (serverOrder.total_paise ? serverOrder.total_paise / 100 : total),
      whatsappHandoff,
      details: detailsData,
      status: serverOrder.status || 'pending_whatsapp',
      createdAt: serverOrder.createdAt || serverOrder.created_at || new Date().toISOString(),
    };

    // Persist to user orders list in localStorage & customer account
    addOrder(newOrder);

    return newOrder;
  } finally {
    orderInProgress = false;
  }
}

export function generateWhatsAppMessage(order) {
  const isPreorder = Boolean(order.isPreorder || order.orderType === 'preorder');
  const lines = [
    isPreorder ? `Hello BEAR! I'd like to request a preorder.` : `Hello BEAR! I'd like to place an order.`,
    ``,
    `${isPreorder ? 'Preorder' : 'Order'}: ${order.orderNumber || order.id}`,
    ``,
    ...(order.items || []).map(
      (item) => `• ${item.name} — ${item.size} / ${item.colour} × ${item.quantity || 1}`
    ),
    ``,
    `Items Subtotal: ₹${(order.total || 0).toLocaleString('en-IN')} (Shipping & timing confirmed on WhatsApp)`,
    ``,
    `Delivery to: ${order.details?.address || ''}${order.details?.locality ? ', ' + order.details.locality : ''}, ${order.details?.city || ''}${order.details?.district ? ' (' + order.details.district + ')' : ''}, ${order.details?.state || ''} — ${order.details?.pincode || ''}`,
    `Name: ${order.details?.fullName || ''}`,
    `Mobile: ${order.details?.mobile || ''}`,
  ];
  return lines.join('\n');
}

export default { validateBag, validateDetails, submitOrder, generateWhatsAppMessage };
