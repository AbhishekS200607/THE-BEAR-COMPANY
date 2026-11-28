import { getMode } from '../state/store.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { getDemoOrders } from '../services/accountService.js';
import { API_V1 } from '../config/api.js';

function getOrderRefFromHash() {
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx === -1) return null;
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  return params.get('ref') || params.get('order') || null;
}

function readStoredReceipt(ref) {
  try {
    // If an explicit reference is in the URL, only return that exact receipt (never fall back to last order)
    if (ref) {
      const keyed = sessionStorage.getItem(`bear_order_receipt_${ref}`);
      return keyed ? JSON.parse(keyed) : null;
    }

    // Only when URL has no reference, use the last receipt in the browser session
    const lastRef = sessionStorage.getItem('bear_last_order_ref');
    if (lastRef) {
      const keyed = sessionStorage.getItem(`bear_order_receipt_${lastRef}`);
      if (keyed) return JSON.parse(keyed);
    }
    const legacy = sessionStorage.getItem('bear_last_order');
    if (legacy) return JSON.parse(legacy);
  } catch { /* ignore */ }
  return null;
}

/**
 * Renders the durable order receipt page keyed by actual order reference.
 */
export async function render(container, orderData = null) {
  const mode = getMode();
  const isSow = mode === 'sow';
  const refFromUrl = getOrderRefFromHash();

  let order = orderData || readStoredReceipt(refFromUrl);

  // If only an order reference exists (or to sync live status), check stored account orders
  if (!order && refFromUrl) {
    try {
      const orders = await getDemoOrders();
      const found = orders.find((o) => o.orderNumber === refFromUrl || o.id === refFromUrl);
      if (found) {
        order = {
          id: found.orderNumber || found.id,
          orderNumber: found.orderNumber || found.id,
          status: found.status || 'pending_whatsapp',
          date: found.date || new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }),
          items: (found.items || []).map((i) => ({
            name: i.name,
            size: i.size || 'M',
            colour: i.colour || 'Standard',
            qty: i.quantity || i.qty || 1,
            price: i.price || 0,
          })),
          address: {
            name: found.details?.fullName || 'Customer',
            line: found.details?.address || '',
            city: found.details?.city || '',
            state: found.details?.state || '',
            pin: found.details?.pincode || '',
            mobile: found.details?.mobile || '',
          },
          payment: 'WhatsApp-Assisted Order (No Online Payment Gateway)',
          shipping: 'Pending · Confirmed on WhatsApp',
          eta: 'Confirmed on WhatsApp',
          grandTotal: found.total,
          whatsappUrl: found.whatsappUrl || null,
        };
      }
    } catch { /* ignore */ }
  }

  // Empty state if no valid order reference exists (never fabricate fictional order details)
  if (!order || !(order.orderNumber || order.id)) {
    const safeRefText = refFromUrl ? String(refFromUrl).replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch])) : '';
    container.innerHTML = `
      <div class="w-full max-w-[640px] mx-auto px-4 sm:px-6 pt-24 pb-32 text-center">
        <div class="w-16 h-16 rounded-full bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto mb-4">
          <span class="material-symbols-outlined text-[30px] text-zinc-400">receipt_long</span>
        </div>
        <h1 class="font-headline text-2xl font-extrabold uppercase text-zinc-950 mb-2">${safeRefText ? 'Receipt Not Found' : 'No Order Receipt Found'}</h1>
        <p class="text-xs sm:text-sm text-zinc-500 mb-6 max-w-md mx-auto">
          ${safeRefText
            ? `No authorized receipt was found for reference "${safeRefText}". Track your order using your order number and mobile number.`
            : `We couldn't find an active order reference in this session. Track an existing order using your order number and mobile number, or continue shopping.`}
        </p>
        <div class="flex flex-wrap items-center justify-center gap-3">
          <a href="#track-order" class="px-6 py-3 rounded-full bg-black text-white text-xs font-bold uppercase font-headline no-underline">Track Order</a>
          <a href="#collection" class="px-6 py-3 rounded-full border border-zinc-300 text-zinc-800 hover:bg-zinc-100 text-xs font-bold uppercase font-headline no-underline">Browse Collection</a>
        </div>
      </div>
    `;
    return;
  }

  // Sync live status from server if phone is available
  const orderRef = order.orderNumber || order.id;
  const phoneForLookup = (order.address?.mobile || order.customerPhone || '').replace(/[^0-9]/g, '').slice(-10);
  if (orderRef && phoneForLookup.length === 10) {
    try {
      const trackRes = await fetch(`${API_V1}/orders/track?orderNumber=${encodeURIComponent(orderRef)}&phone=${encodeURIComponent(phoneForLookup)}`);
      if (trackRes.ok) {
        const trackJson = await trackRes.json();
        if (trackJson.success && trackJson.data?.status) {
          order.status = trackJson.data.status;
          try {
            sessionStorage.setItem(`bear_order_receipt_${orderRef}`, JSON.stringify(order));
          } catch { /* ignore */ }
        }
      }
    } catch { /* keep cached status on network issue */ }
  }

  const serverStatus = String(order.status || 'pending_whatsapp').toLowerCase();
  const isPreorderOrder = Boolean(order.isPreorder || order.orderType === 'preorder');
  const isServerConfirmed = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'].includes(serverStatus);
  const isExpired = serverStatus === 'expired' || (serverStatus === 'pending_whatsapp' && order.reservationExpiresAt && new Date(order.reservationExpiresAt).getTime() <= Date.now());
  const isCancelled = serverStatus === 'cancelled' || isExpired;

  const statusBadgeLabel = isExpired
    ? 'EXPIRED · PLACE A NEW ORDER'
    : isCancelled
    ? 'CANCELLED'
    : isServerConfirmed
    ? 'ORDER CONFIRMED'
    : isPreorderOrder
    ? 'PREORDER REQUEST RECEIVED · AWAITING STORE CONFIRMATION'
    : 'ORDER REQUEST RECEIVED · AWAITING STORE CONFIRMATION';
  const statusHeadline = isExpired
    ? 'Expired · Place a new order.'
    : isCancelled
    ? 'This Reservation Was Cancelled.'
    : isServerConfirmed
    ? (isSow ? 'Your SOW Drop Is Confirmed.' : 'Your Drop Is Confirmed.')
    : isPreorderOrder
    ? (isSow ? 'Your SOW Preorder Is Requested.' : 'Your Preorder Request Is Received.')
    : (isSow ? 'Your SOW Drop Is Reserved.' : 'Your Drop Is Reserved.');
  const statusSubcopy = isCancelled
    ? 'Stock for this reservation has been released. You can place a new order anytime.'
    : isServerConfirmed
    ? 'Our store team has verified your order and queued it for dispatch.'
    : isPreorderOrder
    ? 'Preorder request received · Awaiting store confirmation. Dispatch timing will be confirmed on WhatsApp.'
    : 'Your stock is reserved. Our store team will update your status to Confirmed once your WhatsApp order message is verified.';

  const total    = order.grandTotal ?? order.items.reduce((s, i) => s + i.price * i.qty, 0);
  const discount  = order.discount || 0;
  const accentBtn   = isSow ? 'bg-[#80534C] hover:bg-[#6b4540]' : 'bg-black hover:bg-zinc-800';
  const accentText  = isSow ? 'text-[#80534C]' : 'text-zinc-950';
  const accentLight = isSow ? 'bg-[#FAF7F5] border-[#EFE7DF]' : 'bg-zinc-50 border-zinc-200';
  const accentDot   = isSow ? 'bg-[#80534C]' : 'bg-black';
  const accentBorder = isSow ? 'border-[#80534C]' : 'border-black';

  const page = document.createElement('div');
  page.className = 'w-full max-w-[720px] mx-auto px-4 sm:px-6 md:px-8 pt-20 md:pt-28 pb-32 md:pb-16 text-zinc-900';

  page.innerHTML = `
    <!-- Confirmation Hero -->
    <div class="text-center mb-10">
      <div class="w-16 h-16 rounded-full ${accentLight} border-2 ${accentBorder} flex items-center justify-center mx-auto mb-4" style="animation: popIn 0.5s cubic-bezier(0.34,1.56,0.64,1) both">
        <span class="material-symbols-outlined text-[32px] ${accentText}">check_circle</span>
      </div>
      <p class="font-headline text-xs font-bold uppercase tracking-widest ${isCancelled ? 'text-red-600' : (isServerConfirmed ? 'text-emerald-700' : 'text-amber-700')} mb-1">${statusBadgeLabel}</p>
      <h1 class="font-headline text-2xl sm:text-4xl font-extrabold uppercase tracking-tight text-zinc-950">
        ${statusHeadline}
      </h1>
      <p class="text-xs sm:text-sm text-zinc-500 mt-2 max-w-sm mx-auto">
        ${statusSubcopy}
      </p>

      <!-- Order ID Badge -->
      <div class="inline-flex items-center gap-2 mt-4 px-4 py-2 rounded-full ${accentLight} border font-mono text-xs font-bold text-zinc-700">
        <span class="material-symbols-outlined text-[14px] ${accentText}">tag</span>
        <span>Order ${orderRef}</span>
        <span class="text-zinc-400">·</span>
        <span class="text-zinc-500 font-normal">${order.date}</span>
      </div>
      ${order.whatsappUrl && !isServerConfirmed && !isCancelled ? `
      <div class="mt-4">
        <a href="${order.whatsappUrl}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#25D366] hover:bg-[#20ba59] text-white text-xs font-bold uppercase font-headline no-underline shadow-xs">
          <span>Open WhatsApp Order Message</span>
        </a>
      </div>
      ` : ''}
    </div>

    <!-- Delivery Info Banner -->
    <div class="flex items-center gap-3 p-4 rounded-none sm:rounded-sm ${accentLight} border mb-8">
      <span class="material-symbols-outlined text-[22px] text-zinc-700 shrink-0">local_shipping</span>
      <div class="flex-1 min-w-0">
        <p class="font-headline text-xs font-bold uppercase tracking-wider text-zinc-950">Delivery &amp; Shipping: <span class="text-zinc-700">${order.eta || 'Confirmed on WhatsApp'}</span></p>
        <p class="text-[11px] text-zinc-500 mt-0.5">We ship through standard courier partners such as DTDC. We’ll confirm delivery availability, shipping charges, and estimated timing for your PIN code on WhatsApp. Tracking details are shared after dispatch.</p>
      </div>
      <a href="#track-order?orderNumber=${encodeURIComponent(orderRef)}" id="oc-track-btn" class="shrink-0 px-3 py-1.5 rounded-full border border-zinc-300 text-zinc-700 font-headline text-[11px] font-bold uppercase tracking-wider hover:border-black hover:text-black transition-colors">
        Track
      </a>
    </div>

    <!-- Order Items -->
    <div class="bg-white border border-zinc-200 rounded-none sm:rounded-sm p-5 sm:p-6 mb-6">
      <div class="flex items-center gap-2 mb-4 pb-3 border-b border-zinc-100">
        <span class="w-2 h-2 rounded-full ${accentDot}"></span>
        <h2 class="font-headline text-xs font-bold uppercase tracking-wider text-zinc-950">Order Summary</h2>
      </div>

      <div class="divide-y divide-zinc-100">
        ${order.items.map(item => `
          <div class="py-3.5 flex items-center gap-3">
            <div class="w-12 h-14 rounded-lg bg-zinc-100 border border-zinc-200 shrink-0 flex items-center justify-center">
              <span class="font-headline text-[10px] font-bold text-zinc-400 uppercase">${item.name.split(' ').slice(0,2).map(w => w[0]).join('')}</span>
            </div>
            <div class="flex-1 min-w-0">
              <p class="font-headline text-xs font-bold text-zinc-950 truncate">${item.name}</p>
              <p class="text-[11px] text-zinc-400 mt-0.5">${item.colour} · Size ${item.size} · Qty ${item.qty}</p>
            </div>
            <span class="font-headline text-xs font-bold text-zinc-950 shrink-0">${formatCurrency(item.price * item.qty)}</span>
          </div>
        `).join('')}
      </div>

      <!-- Totals -->
      <div class="mt-4 pt-4 border-t border-zinc-100 space-y-2 text-xs">
        <div class="flex justify-between text-zinc-600">
          <span>Subtotal</span>
          <span class="font-bold text-zinc-950">${formatCurrency(order.items.reduce((s, i) => s + i.price * i.qty, 0))}</span>
        </div>
        ${discount > 0 ? `
        <div class="flex justify-between text-emerald-700">
          <span>Coupon (${order.coupon})</span>
          <span class="font-bold">-${formatCurrency(discount)}</span>
        </div>` : ''}
        <div class="flex justify-between text-zinc-600">
          <span>Shipping (DTDC / Standard Courier)</span>
          <span class="font-semibold text-zinc-700 text-[11px]">${typeof order.shippingFee === 'number' && order.shippingFee > 0 ? formatCurrency(order.shippingFee) : 'Pending · Confirmed on WhatsApp'}</span>
        </div>
        <div class="flex justify-between font-headline font-extrabold text-sm text-zinc-950 pt-2 border-t border-zinc-100">
          <span>${typeof order.shippingFee === 'number' && order.shippingFee > 0 ? 'Order Total' : 'Items Subtotal'}</span>
          <span>${formatCurrency(total)}</span>
        </div>
      </div>
    </div>

    <!-- Delivery & Payment Details -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
      <div class="bg-white border border-zinc-200 rounded-none sm:rounded-sm p-5">
        <div class="flex items-center gap-2 mb-3">
          <span class="material-symbols-outlined text-[16px] text-zinc-400">location_on</span>
          <h3 class="font-headline text-[11px] font-bold uppercase tracking-wider text-zinc-500">Delivery Address</h3>
        </div>
        <p class="font-headline text-xs font-bold text-zinc-950">${order.address.name}</p>
        <p class="text-xs text-zinc-600 mt-0.5 leading-relaxed">${order.address.line}<br/>${order.address.city}, ${order.address.state} — ${order.address.pin}</p>
      </div>

      <div class="bg-white border border-zinc-200 rounded-none sm:rounded-sm p-5">
        <div class="flex items-center gap-2 mb-3">
          <span class="material-symbols-outlined text-[16px] text-zinc-400">chat</span>
          <h3 class="font-headline text-[11px] font-bold uppercase tracking-wider text-zinc-500">Order &amp; Payment Flow</h3>
        </div>
        <p class="font-headline text-xs font-bold text-zinc-950">${order.payment || 'WhatsApp-Assisted Order'}</p>
        <p class="text-xs text-zinc-600 mt-0.5">${isServerConfirmed ? 'Confirmed by store team. No online payment gateway used.' : 'Awaiting store confirmation on WhatsApp. No online payment gateway.'}</p>
        <div class="flex items-center gap-1 mt-2">
          <span class="material-symbols-outlined text-[13px] ${isServerConfirmed ? 'text-emerald-600' : 'text-amber-600'}">${isServerConfirmed ? 'check_circle' : 'schedule'}</span>
          <span class="text-[11px] ${isServerConfirmed ? 'text-emerald-700' : 'text-amber-700'} font-bold">${isServerConfirmed ? 'Store Confirmed' : 'Awaiting Store Confirmation'}</span>
        </div>
      </div>
    </div>

    <!-- What Happens Next -->
    <div class="bg-white border border-zinc-200 rounded-none sm:rounded-sm p-5 sm:p-6 mb-8">
      <div class="flex items-center gap-2 mb-5 pb-3 border-b border-zinc-100">
        <span class="w-2 h-2 rounded-full ${accentDot}"></span>
        <h2 class="font-headline text-xs font-bold uppercase tracking-wider text-zinc-950">What Happens Next</h2>
      </div>
      <div class="space-y-4">
        ${[
          { step: '01', icon: 'chat',           title: 'WhatsApp Confirmation', desc: 'We confirm delivery availability, shipping charges, and timing for your PIN code on WhatsApp.' },
          { step: '02', icon: 'inventory_2',    title: 'Packing & Dispatch',    desc: 'Once confirmed, your order is packed and handed over to a standard courier partner such as DTDC.' },
          { step: '03', icon: 'local_shipping', title: 'Courier Tracking',      desc: 'Tracking details and consignment number are shared after dispatch on WhatsApp and Track Order.' },
        ].map(s => `
          <div class="flex items-start gap-3">
            <div class="w-8 h-8 rounded-full ${accentLight} border flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[16px] ${accentText}">${s.icon}</span>
            </div>
            <div>
              <p class="font-headline text-xs font-bold text-zinc-950 uppercase">${s.step}. ${s.title}</p>
              <p class="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">${s.desc}</p>
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <!-- CTA Row -->
    <div class="flex flex-col sm:flex-row gap-3">
      <a href="#collection" class="flex-1 py-3 rounded-full ${accentBtn} text-white font-headline text-xs font-bold uppercase tracking-wider transition-colors shadow-sm text-center">
        Continue Shopping
      </a>
      <a href="#account" class="flex-1 py-3 rounded-full border border-zinc-300 hover:border-black text-zinc-800 hover:text-black font-headline text-xs font-bold uppercase tracking-wider transition-colors text-center">
        View My Orders
      </a>
      <a href="https://wa.me/919605210198" target="_blank" rel="noopener noreferrer"
        class="flex-1 py-3 rounded-full border border-emerald-300 hover:border-emerald-600 text-emerald-700 hover:text-emerald-800 font-headline text-xs font-bold uppercase tracking-wider transition-colors text-center flex items-center justify-center gap-1.5">
        <span class="material-symbols-outlined text-[14px]">chat</span>
        <span>WhatsApp Support</span>
      </a>
    </div>
  `;

  container.innerHTML = '';
  container.appendChild(page);
  page.querySelector('#oc-track-btn')?.addEventListener('click', () => {
    try {
      if (orderRef && phoneForLookup.length === 10) {
        sessionStorage.setItem('bear_track_prefill', JSON.stringify({ orderNumber: orderRef, phone: phoneForLookup }));
      }
    } catch {}
  });
}

export default { render };
