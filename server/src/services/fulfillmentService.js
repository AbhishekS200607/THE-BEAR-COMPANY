import { supabaseAdmin } from '../config/supabase.js';

/**
 * BEAR Fulfillment Service
 * Powers warehouse operations, order pipelines, packing checklists, and audit timelines.
 */

function isPreorderOrder(order) {
  return (
    order.order_type === 'preorder' ||
    (order.order_number || '').includes('-PRE-') ||
    (order.order_items || []).some((i) => i.fulfillment_type === 'preorder')
  );
}

function isOrderReadyToShip(order) {
  return (
    order.status !== 'shipped' &&
    (order.packing_status === 'ready_to_ship' || order.packing_status === 'packed')
  );
}

function isOrderInToPack(order) {
  if (isOrderReadyToShip(order)) return false;
  if (isPreorderOrder(order)) {
    return order.status === 'processing';
  }
  return order.status === 'confirmed' || order.status === 'processing';
}

function isOrderShipped(order) {
  return order.status === 'shipped';
}

async function fetchProductLookupForOrders(orders) {
  const variantIds = new Set();
  const skus = new Set();

  for (const o of orders) {
    for (const item of o.order_items || []) {
      if (item.variant_id) variantIds.add(item.variant_id);
      if (item.sku) skus.add(item.sku);
    }
  }

  const variantById = new Map();
  const variantBySku = new Map();

  try {
    const queries = [];
    if (variantIds.size > 0) {
      queries.push(
        supabaseAdmin
          .from('product_variants')
          .select('id, sku, product_id')
          .in('id', Array.from(variantIds))
      );
    }
    if (skus.size > 0) {
      queries.push(
        supabaseAdmin
          .from('product_variants')
          .select('id, sku, product_id')
          .in('sku', Array.from(skus))
      );
    }

    const results = await Promise.all(queries);
    const productIds = new Set();

    for (const res of results) {
      for (const v of res.data || []) {
        variantById.set(v.id, v);
        if (v.sku) variantBySku.set(v.sku, v);
        if (v.product_id) productIds.add(v.product_id);
      }
    }

    const productById = new Map();
    if (productIds.size > 0) {
      const { data: products } = await supabaseAdmin
        .from('products')
        .select('id, mode, product_images(image_url, is_primary, display_order)')
        .in('id', Array.from(productIds));

      for (const p of products || []) {
        const imgs = (p.product_images || []).slice().sort((a, b) => {
          if (a.is_primary && !b.is_primary) return -1;
          if (!a.is_primary && b.is_primary) return 1;
          return (a.display_order || 0) - (b.display_order || 0);
        });
        productById.set(p.id, {
          mode: p.mode || 'bear',
          imageUrl: imgs[0]?.image_url || null,
        });
      }
    }

    return { variantById, variantBySku, productById };
  } catch (err) {
    console.warn('[FulfillmentService] Product lookup fallback:', err.message);
    return { variantById, variantBySku, productById: new Map() };
  }
}

function resolveItemProductMeta(item, lookup) {
  const variant =
    (item.variant_id && lookup.variantById.get(item.variant_id)) ||
    (item.sku && lookup.variantBySku.get(item.sku)) ||
    null;
  const product = variant?.product_id ? lookup.productById.get(variant.product_id) : null;
  const mode = product?.mode || ((item.sku || '').startsWith('S-') ? 'sow' : 'bear');
  return {
    mode,
    imageUrl: product?.imageUrl || null,
  };
}

export async function getFulfillmentData(filters = {}) {
  const {
    tab = 'to_pack',
    staffId,
    courier,
    search,
    limit = 50,
    offset = 0,
  } = filters;

  const normalizedTab = tab === 'processing' ? 'to_pack' : tab;
  const activeStatuses = ['confirmed', 'processing', 'shipped'];
  let allOrders = [];

  // Attempt 1: Fetch with full fulfillment schema columns
  try {
    let query = supabaseAdmin
      .from('orders')
      .select(`
        id,
        order_number,
        status,
        customer_name,
        customer_phone,
        delivery_line1,
        delivery_line2,
        delivery_city,
        delivery_state,
        delivery_pincode,
        subtotal_paise,
        discount_paise,
        delivery_fee_paise,
        total_paise,
        carrier_name,
        tracking_number,
        tracking_url,
        admin_notes,
        created_at,
        fulfillment_staff_id,
        packing_status,
        packed_items,
        is_urgent,
        fulfillment_priority,
        printed_at,
        order_items (
          id,
          variant_id,
          product_name,
          size,
          colour_name,
          sku,
          quantity,
          unit_price_paise,
          total_price_paise,
          fulfillment_type
        )
      `)
      .in('status', activeStatuses)
      .order('created_at', { ascending: true });

    if (staffId && staffId !== 'all') {
      query = query.eq('fulfillment_staff_id', staffId);
    }
    if (courier && courier !== 'all') {
      query = query.eq('carrier_name', courier);
    }

    const { data, error } = await query;
    if (error) throw error;
    allOrders = data || [];
  } catch (schemaErr) {
    // Graceful fallback for environments before migration 008 is executed in Supabase
    let query = supabaseAdmin
      .from('orders')
      .select(`
        id,
        order_number,
        status,
        customer_name,
        customer_phone,
        delivery_line1,
        delivery_line2,
        delivery_city,
        delivery_state,
        delivery_pincode,
        subtotal_paise,
        discount_paise,
        delivery_fee_paise,
        total_paise,
        carrier_name,
        tracking_number,
        tracking_url,
        admin_notes,
        created_at,
        order_items (
          id,
          variant_id,
          product_name,
          size,
          colour_name,
          sku,
          quantity,
          unit_price_paise,
          total_price_paise,
          fulfillment_type
        )
      `)
      .in('status', activeStatuses)
      .order('created_at', { ascending: true });

    if (courier && courier !== 'all') {
      query = query.eq('carrier_name', courier);
    }

    const { data } = await query;
    allOrders = (data || []).map((o) => ({
      ...o,
      fulfillment_staff_id: null,
      packing_status: 'unpacked',
      packed_items: [],
      is_urgent: false,
      fulfillment_priority: 0,
      printed_at: null,
    }));
  }

  // Filter in-memory if search string is present (across customer name, order number, phone, AWB, SKU)
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    allOrders = allOrders.filter((o) => {
      const matchOrder = o.order_number?.toLowerCase().includes(q);
      const matchCustomer = o.customer_name?.toLowerCase().includes(q);
      const matchPhone = o.customer_phone?.includes(q);
      const matchAwb = o.tracking_number?.toLowerCase().includes(q);
      const matchSku = (o.order_items || []).some((item) => item.sku?.toLowerCase().includes(q) || item.product_name?.toLowerCase().includes(q));
      return matchOrder || matchCustomer || matchPhone || matchAwb || matchSku;
    });
  }

  // Calculate live tab counts across the 3 fulfillment stages
  const toPackOrders = allOrders.filter(isOrderInToPack);
  const readyToShipOrders = allOrders.filter(isOrderReadyToShip);
  const shippedOrders = allOrders.filter(isOrderShipped).slice().sort(
    (a, b) => new Date(b.created_at) - new Date(a.created_at)
  );

  const tabCounts = {
    to_pack: toPackOrders.length,
    processing: toPackOrders.length,
    ready_to_ship: readyToShipOrders.length,
    shipped: shippedOrders.length,
    all: toPackOrders.length + readyToShipOrders.length + shippedOrders.length,
  };

  let tabFilteredOrders = toPackOrders;
  if (normalizedTab === 'ready_to_ship') {
    tabFilteredOrders = readyToShipOrders;
  } else if (normalizedTab === 'shipped') {
    tabFilteredOrders = shippedOrders;
  } else if (normalizedTab === 'all') {
    tabFilteredOrders = [...toPackOrders, ...readyToShipOrders, ...shippedOrders];
  }

  // Slice paginated window
  const total = tabFilteredOrders.length;
  const paginatedOrders = tabFilteredOrders.slice(Number(offset), Number(offset) + Number(limit));

  const productLookup = await fetchProductLookupForOrders(paginatedOrders);

  // Retrieve staff list for assignment dropdown
  let staffMembers = [];
  try {
    const { data: staffList } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, role')
      .in('role', ['super_admin', 'admin', 'operations_manager', 'customer_support'])
      .order('full_name', { ascending: true });
    staffMembers = staffList || [];
  } catch {}

  const staffMap = new Map(staffMembers.map((s) => [s.id, s.full_name]));

  // Format orders for frontend cockpit
  const orders = paginatedOrders.map((o) => {
    const addressParts = [
      o.delivery_line1,
      o.delivery_line2,
      o.delivery_city,
      o.delivery_state ? `${o.delivery_state} - ${o.delivery_pincode}` : o.delivery_pincode,
    ].filter(Boolean);

    const items = (o.order_items || []).map((i, idx) => {
      const isPacked = Array.isArray(o.packed_items) ? Boolean(o.packed_items[idx]) : false;
      const meta = resolveItemProductMeta(i, productLookup);
      return {
        id: i.id || `item-${idx}`,
        index: idx,
        name: i.product_name,
        size: i.size,
        colour: i.colour_name,
        sku: i.sku || `BEAR-${(i.product_name || 'GARMENT').slice(0, 3).toUpperCase()}-${i.size || 'M'}`,
        qty: i.quantity || 1,
        price: (i.unit_price_paise || (i.quantity ? i.total_price_paise / i.quantity : 0)) / 100,
        imageUrl: meta.imageUrl,
        brandMode: meta.mode,
        isPacked,
      };
    });

    const packedCount = items.filter((i) => i.isPacked).length;
    const isFullyPacked = items.length > 0 && packedCount === items.length;
    const isSow = items.some((i) => i.brandMode === 'sow');

    return {
      id: o.id,
      orderNumber: o.order_number,
      status: o.status,
      isPreorder: isPreorderOrder(o),
      brand: isSow ? 'SOW' : 'BEAR',
      packingStatus: o.packing_status || (isFullyPacked ? 'packed' : packedCount > 0 ? 'partially_packed' : 'unpacked'),
      isUrgent: Boolean(o.is_urgent),
      priority: o.fulfillment_priority || 0,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      shippingAddress: addressParts.join(', '),
      deliveryLine1: o.delivery_line1 || '',
      deliveryLine2: o.delivery_line2 || '',
      deliveryCity: o.delivery_city || '',
      deliveryState: o.delivery_state || '',
      deliveryPincode: o.delivery_pincode || '',
      deliveryFee: o.delivery_fee_paise != null ? o.delivery_fee_paise / 100 : null,
      totalAmount: (o.total_paise || 0) / 100,
      carrierName: o.carrier_name || null,
      trackingNumber: o.tracking_number || null,
      trackingUrl: o.tracking_url || null,
      adminNotes: o.admin_notes || null,
      printedAt: o.printed_at || null,
      assignedStaffId: o.fulfillment_staff_id || null,
      assignedStaffName: o.fulfillment_staff_id ? (staffMap.get(o.fulfillment_staff_id) || 'Warehouse Specialist') : null,
      createdAt: o.created_at,
      items,
      packedCount,
      totalItems: items.length,
    };
  });

  return {
    orders,
    tabCounts,
    staffMembers,
    pagination: {
      total,
      limit: Number(limit),
      offset: Number(offset),
    },
  };
}

export async function assignStaffToOrders(orderIds, staffId, actor = {}) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    throw new Error('At least one order ID must be specified');
  }

  // Update orders
  const { error } = await supabaseAdmin
    .from('orders')
    .update({ fulfillment_staff_id: staffId || null })
    .in('id', orderIds);

  if (error) throw error;

  // Append timeline events
  const timelineEntries = orderIds.map((id) => ({
    order_id: id,
    actor_id: actor.id || null,
    actor_name: actor.fullName || actor.name || 'Admin Specialist',
    action: 'STAFF_ASSIGNED',
    new_state: staffId ? `Staff ID: ${staffId}` : 'Unassigned',
    notes: staffId ? 'Assigned to warehouse fulfillment specialist' : 'Order unassigned',
    metadata: { assignedStaffId: staffId },
  }));

  try {
    await supabaseAdmin.from('order_timeline').insert(timelineEntries);
  } catch (err) {
    console.warn('[FulfillmentService] Failed to insert timeline entries:', err.message);
  }

  return { success: true, count: orderIds.length };
}

export async function updateOrdersStatus(orderIds, newStatus, trackingData = {}, actor = {}) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    throw new Error('At least one order ID must be specified');
  }

  const carrierName = trackingData.carrierName ? String(trackingData.carrierName).trim() : '';
  const trackingNumber = trackingData.trackingNumber ? String(trackingData.trackingNumber).trim() : '';
  const trackingUrl = trackingData.trackingUrl ? String(trackingData.trackingUrl).trim() : '';

  if (newStatus === 'shipped' && (!carrierName || !trackingNumber)) {
    throw new Error('Courier partner and consignment number are required to mark an order as shipped.');
  }

  const updates = {};
  if (newStatus === 'ready_to_ship' || newStatus === 'packed') {
    updates.status = 'processing';
    updates.packing_status = 'ready_to_ship';
  } else {
    updates.status = newStatus;
    if (newStatus === 'shipped') {
      updates.dispatched_at = new Date().toISOString();
    }
  }
  if (carrierName) updates.carrier_name = carrierName;
  if (trackingNumber) updates.tracking_number = trackingNumber;
  if (trackingUrl) updates.tracking_url = trackingUrl;

  const { error } = await supabaseAdmin
    .from('orders')
    .update(updates)
    .in('id', orderIds);

  if (error) throw error;

  // Append timeline entries
  const statusNote =
    newStatus === 'shipped'
      ? `Shipped via ${carrierName} (${trackingNumber})`
      : newStatus === 'ready_to_ship'
        ? 'Marked Ready to Ship'
        : newStatus === 'processing'
          ? 'Moved to To Pack queue'
          : `Order status moved to ${newStatus}`;

  const timelineEntries = orderIds.map((id) => ({
    order_id: id,
    actor_id: actor.id || null,
    actor_name: actor.fullName || actor.name || 'Fulfillment Specialist',
    action: 'STATUS_CHANGE',
    new_state: newStatus,
    notes: statusNote,
    metadata: {
      carrierName: carrierName || undefined,
      trackingNumber: trackingNumber || undefined,
      trackingUrl: trackingUrl || undefined,
    },
  }));

  try {
    await supabaseAdmin.from('order_timeline').insert(timelineEntries);
  } catch (err) {
    console.warn('[FulfillmentService] Failed to insert status change timeline:', err.message);
  }

  return { success: true, count: orderIds.length };
}

export async function updateItemPackingChecklist(orderId, itemIndex, isPacked, actor = {}) {
  // Fetch existing order items & packed_items
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .select('id, packed_items, order_items(id, product_name)')
    .eq('id', orderId)
    .single();

  if (error || !order) throw new Error('Order not found');

  const totalItems = (order.order_items || []).length;
  const currentPacked = Array.isArray(order.packed_items)
    ? [...order.packed_items]
    : new Array(totalItems).fill(false);

  // Extend array if needed
  while (currentPacked.length < totalItems) {
    currentPacked.push(false);
  }

  currentPacked[itemIndex] = Boolean(isPacked);

  const packedCount = currentPacked.filter(Boolean).length;
  let packingStatus = 'unpacked';
  if (packedCount === totalItems && totalItems > 0) {
    packingStatus = 'packed';
  } else if (packedCount > 0) {
    packingStatus = 'partially_packed';
  }

  const { error: updateError } = await supabaseAdmin
    .from('orders')
    .update({
      packed_items: currentPacked,
      packing_status: packingStatus,
    })
    .eq('id', orderId);

  if (updateError) throw updateError;

  // Log to timeline
  const item = order.order_items?.[itemIndex];
  try {
    await supabaseAdmin.from('order_timeline').insert({
      order_id: orderId,
      actor_id: actor.id || null,
      actor_name: actor.fullName || actor.name || 'Warehouse Specialist',
      action: 'ITEM_PACKED',
      previous_state: isPacked ? 'unpacked' : 'packed',
      new_state: isPacked ? 'packed' : 'unpacked',
      notes: `${isPacked ? 'Verified & Packed' : 'Unchecked'}: ${item?.product_name || `Item #${itemIndex + 1}`}`,
      metadata: { itemIndex, isPacked, packingStatus },
    });
  } catch (err) {
    console.warn('[FulfillmentService] Timeline insert error:', err.message);
  }

  return {
    success: true,
    packingStatus,
    packedItems: currentPacked,
    packedCount,
    totalItems,
  };
}

export async function toggleOrderUrgent(orderId, isUrgent, actor = {}) {
  const { error } = await supabaseAdmin
    .from('orders')
    .update({ is_urgent: Boolean(isUrgent) })
    .eq('id', orderId);

  if (error) throw error;

  try {
    await supabaseAdmin.from('order_timeline').insert({
      order_id: orderId,
      actor_id: actor.id || null,
      actor_name: actor.fullName || actor.name || 'Fulfillment Lead',
      action: 'URGENT_FLAGGED',
      new_state: isUrgent ? 'URGENT' : 'NORMAL',
      notes: isUrgent ? 'Marked as priority dispatch order' : 'Removed priority flag',
    });
  } catch {}

  return { success: true, isUrgent: Boolean(isUrgent) };
}

export async function getOrderTimelineEvents(orderId) {
  const { data, error } = await supabaseAdmin
    .from('order_timeline')
    .select('*')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSlipDate(iso) {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function formatInrPaise(paise) {
  const num = Number(paise) || 0;
  const rupees = num / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: num % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function renderOrderSummarySlipsHtml(orders = [], lookup = { variantById: new Map(), variantBySku: new Map(), productById: new Map() }) {
  const list = Array.isArray(orders) ? orders : [];
  if (list.length === 0) {
    return '<!DOCTYPE html><html><body style="font-family:sans-serif;padding:24px;background:#FBF8F2;color:#111;"><h2>BEAR.</h2><p>No orders selected for printing.</p></body></html>';
  }

  const slipsHtml = list.map((o) => {
    const items = o.order_items || [];
    const isSow =
      o.brand === 'SOW' ||
      items.some((i) => resolveItemProductMeta(i, lookup).mode === 'sow');
    const brandName = isSow ? 'SOW' : 'BEAR';
    const brandHeading = `${brandName}.`;

    const computedItemsSubtotal = items.reduce((sum, i) => {
      const linePaise =
        i.total_price_paise != null
          ? Number(i.total_price_paise)
          : (Number(i.unit_price_paise) || 0) * (Number(i.quantity) || 1);
      return sum + linePaise;
    }, 0);

    const itemsSubtotalPaise =
      o.subtotal_paise != null ? Number(o.subtotal_paise) : computedItemsSubtotal;
    const discountPaise = Number(o.discount_paise) || 0;
    const isDeliveryPending =
      o.delivery_fee_paise === null ||
      o.delivery_fee_paise === undefined ||
      o.delivery_pending === true;
    const deliveryPaise = isDeliveryPending ? 0 : Number(o.delivery_fee_paise) || 0;

    const finalTotalPaise =
      o.total_paise != null
        ? Number(o.total_paise)
        : Math.max(0, itemsSubtotalPaise - discountPaise + deliveryPaise);

    const pendingSubtotalPaise = Math.max(0, itemsSubtotalPaise - discountPaise);

    return `
    <div class="slip">
      <div class="slip-header">
        <div class="brand">${brandHeading}</div>
        <div class="doc-title">ORDER SUMMARY</div>
        <div class="doc-meta">Order ${escapeHtml(o.order_number)}</div>
        <div class="doc-meta">${escapeHtml(formatSlipDate(o.created_at))}</div>
      </div>

      <table>
        <thead>
          <tr>
            <th class="col-product">PRODUCT</th>
            <th class="col-qty">QTY</th>
            <th class="col-amount">AMOUNT</th>
          </tr>
        </thead>
        <tbody>
          ${items.map((i) => {
            const linePaise =
              i.total_price_paise != null
                ? Number(i.total_price_paise)
                : (Number(i.unit_price_paise) || 0) * (Number(i.quantity) || 1);
            const variantMeta = [i.colour_name, i.size].filter(Boolean).join(' / ');
            return `
            <tr>
              <td class="col-product">
                <div class="product-name">${escapeHtml(i.product_name)}</div>
                ${variantMeta ? `<div class="product-variant">${escapeHtml(variantMeta)}</div>` : ''}
              </td>
              <td class="col-qty">${Number(i.quantity) || 1}</td>
              <td class="col-amount">${escapeHtml(formatInrPaise(linePaise))}</td>
            </tr>
            `;
          }).join('')}
        </tbody>
      </table>

      <div class="totals-wrap">
        <table class="totals-table">
          <tbody>
            <tr>
              <td class="totals-label">Items subtotal</td>
              <td class="totals-val">${escapeHtml(formatInrPaise(itemsSubtotalPaise))}</td>
            </tr>
            ${discountPaise > 0 ? `
            <tr>
              <td class="totals-label">Discount</td>
              <td class="totals-val">-${escapeHtml(formatInrPaise(discountPaise))}</td>
            </tr>
            ` : ''}
            ${isDeliveryPending ? `
            <tr>
              <td colspan="2" class="totals-note">Delivery charge to be confirmed</td>
            </tr>
            <tr class="totals-final-row">
              <td class="totals-final-label">Items subtotal</td>
              <td class="totals-final-val">${escapeHtml(formatInrPaise(pendingSubtotalPaise))}</td>
            </tr>
            ` : `
            ${deliveryPaise > 0 ? `
            <tr>
              <td class="totals-label">Delivery charge</td>
              <td class="totals-val">${escapeHtml(formatInrPaise(deliveryPaise))}</td>
            </tr>
            ` : ''}
            <tr class="totals-final-row">
              <td class="totals-final-label">TOTAL</td>
              <td class="totals-final-val">${escapeHtml(formatInrPaise(finalTotalPaise))}</td>
            </tr>
            `}
          </tbody>
        </table>
      </div>

      <div class="slip-footer">
        <div class="thank-you">Thank you for shopping with ${brandName}.</div>
        <div class="origin">Ambalapuzha, Alappuzha, Kerala &middot; 688561.</div>
      </div>
    </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Order Summary${list.length > 1 ? `s (${list.length})` : list[0] ? ` — ${escapeHtml(list[0].order_number)}` : ''}</title>
  <style>
    @page { size: A5 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background-color: #EFEAE0; color: #111111; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 10.5px; line-height: 1.4; -webkit-font-smoothing: antialiased; }
    .no-print { padding: 10px 14px; background: #111111; color: #FFFFFF; text-align: center; font-size: 12px; font-weight: 600; }
    .no-print button { margin-left: 10px; padding: 5px 14px; background: #FFFFFF; color: #111111; border: none; border-radius: 4px; font-weight: 700; cursor: pointer; }
    .slip { width: 148mm; min-height: 210mm; margin: 14px auto; padding: 14mm 12mm; background-color: #FBF8F2; box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08); page-break-after: always; break-after: page; }
    .slip:last-child { page-break-after: auto; break-after: auto; }
    .slip-header { text-align: center; margin-bottom: 18px; }
    .brand { font-size: 26px; font-weight: 900; letter-spacing: -0.04em; line-height: 1; color: #111111; margin-bottom: 12px; }
    .doc-title { font-size: 12.5px; font-weight: 800; letter-spacing: 0.08em; color: #111111; margin-bottom: 5px; }
    .doc-meta { font-size: 11px; color: #27272A; line-height: 1.45; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th { padding: 7px 4px; border-top: 1px solid #111111; border-bottom: 1px solid #111111; font-size: 9.5px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; color: #111111; }
    td { padding: 8px 4px; border-bottom: 1px solid #D6D0C4; vertical-align: top; color: #111111; }
    tbody tr:last-child td { border-bottom: 1px solid #111111; }
    .col-product { text-align: left; width: 62%; }
    .col-qty { text-align: center; width: 14%; }
    .col-amount { text-align: right; width: 24%; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .product-name { font-weight: 700; font-size: 11px; color: #111111; }
    .product-variant { font-size: 10px; color: #3F3F46; margin-top: 2px; }
    .totals-wrap { margin-top: 8px; display: flex; justify-content: flex-end; break-inside: avoid; page-break-inside: avoid; }
    .totals-table { width: 60%; min-width: 180px; }
    .totals-table td { border-bottom: none; padding: 3px 4px; font-size: 10.5px; }
    .totals-label { text-align: left; color: #27272A; }
    .totals-val { text-align: right; color: #111111; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals-note { text-align: right; color: #3F3F46; font-size: 9.5px; padding-top: 4px; padding-bottom: 4px; }
    .totals-final-row td { border-top: 1px solid #111111; border-bottom: 1px solid #111111; padding: 6px 4px; font-size: 12.5px; font-weight: 800; color: #111111; }
    .totals-final-label { text-align: left; }
    .totals-final-val { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .slip-footer { text-align: center; margin-top: 24px; break-inside: avoid; page-break-inside: avoid; }
    .thank-you { font-size: 11px; font-weight: 700; color: #111111; margin-bottom: 3px; }
    .origin { font-size: 10px; color: #3F3F46; }
    @media print {
      html, body { background-color: #FBF8F2; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      .no-print { display: none !important; }
      .slip { width: 100%; min-height: auto; padding: 0; margin: 0; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    ORDER SUMMARY${list.length > 1 ? `S (${list.length} ORDERS)` : ''}
    <button onclick="window.print()">Print / Save PDF</button>
  </div>
  ${slipsHtml}
</body>
</html>`;
}

export async function renderBatchPackingSlipsHtml(orderIds = [], options = {}) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    return renderOrderSummarySlipsHtml([]);
  }

  const { data: orders } = await supabaseAdmin
    .from('orders')
    .select(`
      id,
      order_number,
      subtotal_paise,
      discount_paise,
      delivery_fee_paise,
      total_paise,
      created_at,
      order_items (
        variant_id,
        product_name,
        size,
        colour_name,
        sku,
        quantity,
        unit_price_paise,
        total_price_paise
      )
    `)
    .in('id', orderIds);

  const overrideFee =
    options?.deliveryFee !== undefined && Number.isFinite(Number(options.deliveryFee)) && Number(options.deliveryFee) >= 0
      ? Math.round(Number(options.deliveryFee) * 100)
      : null;

  const list = (orders || []).map((o) => {
    if (overrideFee !== null && (!o.delivery_fee_paise || Number(o.delivery_fee_paise) === 0)) {
      const sub = Number(o.subtotal_paise) || 0;
      const disc = Number(o.discount_paise) || 0;
      return {
        ...o,
        delivery_fee_paise: overrideFee,
        total_paise: Math.max(0, sub - disc + overrideFee),
      };
    }
    return o;
  });
  const lookup = await fetchProductLookupForOrders(list);
  return renderOrderSummarySlipsHtml(list, lookup);
}
