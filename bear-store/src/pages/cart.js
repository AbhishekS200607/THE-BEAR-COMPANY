import { getCart, removeFromCart, updateCartQty, subscribe, getMode } from '../state/store.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { renderEmptyIllustration } from '../components/emptyState.js';
import { getAllActiveProducts } from '../services/productService.js';
import { createProductCard } from '../components/productCard.js';
import { showToast } from '../components/toast.js';
import { hasAuth } from '../services/accountService.js';
import {
  refreshCartAvailability,
  fetchMyRestockAlerts,
  enableRestockAlert,
  disableRestockAlert,
} from '../services/cartAvailabilityService.js';

function makePlaceholderSVG(name, mode = 'bear') {
  const bg = mode === 'sow' ? '#EFE7DF' : '#F0F0EE';
  const text = mode === 'sow' ? '#8A625B' : '#777777';
  const init = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return `<svg viewBox="0 0 80 96" xmlns="http://www.w3.org/2000/svg" width="80" height="96"><rect width="80" height="96" fill="${bg}"/><text x="40" y="52" font-family="Inter,system-ui" font-size="22" font-weight="700" fill="${text}" text-anchor="middle" dominant-baseline="middle" opacity="0.4">${init}</text></svg>`;
}

export function render(container) {
  const page = document.createElement('div');
  page.className = 'w-full max-w-[1360px] mx-auto px-4 sm:px-6 md:px-gutter-desktop pt-20 md:pt-24 pb-32';
  let activeProducts = [];
  let availabilityState = { loading: true, ok: true, items: [], availableItems: [], unavailableItems: [] };
  let restockSet = new Set();

  async function syncAvailability() {
    const cart = getCart();
    if (cart.length === 0) {
      availabilityState = { loading: false, ok: true, items: [], availableItems: [], unavailableItems: [] };
      buildPage();
      return;
    }
    availabilityState = { ...availabilityState, loading: true };
    const [avail, alerts, products] = await Promise.all([
      refreshCartAvailability(cart),
      fetchMyRestockAlerts(),
      getAllActiveProducts().catch(() => []),
    ]);
    activeProducts = products || activeProducts;
    restockSet = alerts;
    availabilityState = { loading: false, ...avail };
    buildPage();
  }

  function buildPage() {
    const cart = getCart();
    const mode = getMode();
    const availMap = new Map(
      availabilityState.items.map((e) => [`${e.item.id}::${e.item.size}::${e.item.colour}`, e])
    );

    const availableItems = availabilityState.ok && !availabilityState.loading
      ? availabilityState.availableItems.map((e) => e.item)
      : cart;
    const unavailableEntries = availabilityState.ok && !availabilityState.loading
      ? availabilityState.unavailableItems
      : [];
    const availableTotal = availableItems.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 1), 0);
    const hasMixed = availableItems.length > 0 && unavailableEntries.length > 0;
    const allUnavailable = cart.length > 0 && availableItems.length === 0 && unavailableEntries.length > 0;
    const lookupFailed = cart.length > 0 && !availabilityState.loading && !availabilityState.ok;

    const isProductInStock = (p) =>
      Boolean(p && !p.isComingSoon && !p.isStockout && Array.isArray(p.sizes) && p.sizes.some((s) => s.available));

    const cartProductIds = new Set(cart.map((i) => i.id));
    let recommendations = activeProducts.filter((p) => isProductInStock(p) && p.mode === mode && !cartProductIds.has(p.id));
    if (recommendations.length < 4) {
      const extra = activeProducts.filter(
        (p) => isProductInStock(p) && !cartProductIds.has(p.id) && !recommendations.some((r) => r.id === p.id)
      );
      recommendations = [...recommendations, ...extra];
    }
    const displayedRecommendations = recommendations.slice(0, 4);

    page.innerHTML = `
      <div class="mb-6">
        <h1 class="font-headline text-2xl md:text-3xl font-extrabold uppercase text-zinc-950">Your Bag (${cart.reduce((s, i) => s + (i.quantity || 1), 0)})</h1>
      </div>
      ${
        cart.length === 0
          ? `<div class="py-20 text-center bg-white rounded-2xl border border-zinc-200">
              ${renderEmptyIllustration('bag')}
              <h2 class="font-headline text-xl font-bold uppercase text-zinc-950 mb-1">Your bag is empty</h2>
              <p class="text-xs text-zinc-500 mb-6 max-w-sm mx-auto">Explore high-performance garments engineered for discipline, movement, and daily training.</p>
              <a href="#collection" class="inline-block px-8 py-3 rounded-full bg-black text-white text-xs font-bold uppercase font-headline tracking-wider hover:bg-zinc-800 transition-colors shadow-sm no-underline">Shop Collection</a>
            </div>`
          : `
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div class="lg:col-span-8 flex flex-col gap-4">
                <div class="p-4 bg-zinc-50 rounded-xl border border-zinc-200 text-xs text-zinc-600 leading-relaxed">
                  We ship through standard courier partners such as DTDC. We’ll confirm delivery availability, shipping charges, and estimated timing for your PIN code on WhatsApp. Tracking details are shared after dispatch.
                </div>

                ${lookupFailed ? `
                  <div class="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900">
                    <span>Couldn’t check availability · Please retry before checkout.</span>
                    <button id="cart-retry-availability" class="px-3.5 py-1.5 rounded-full bg-amber-900 text-white font-bold uppercase text-[11px] cursor-pointer">Retry</button>
                  </div>
                ` : ''}

                ${hasMixed ? `
                  <div class="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1">
                    <p class="font-bold">Some items in your bag are currently unavailable:</p>
                    <p>${unavailableEntries.map((u) => `${u.item.name} (${u.item.colour}, ${u.item.size}) — ${u.badge}`).join('; ')}. They are excluded from your checkout total and will stay in your bag.</p>
                  </div>
                ` : ''}

                <div class="bg-white rounded-xl border border-zinc-200 divide-y divide-zinc-100 p-4 sm:p-6 shadow-2xs">
                  ${cart.map((item) => {
                    const entry = availMap.get(`${item.id}::${item.size}::${item.colour}`);
                    const isUnavail = entry && !entry.available;
                    const variantId = entry?.variantId || item.variantId || '';
                    const isNotified = variantId && restockSet.has(variantId);
                    const productHref = `#product/${encodeURIComponent(entry?.productSlug || item.slug || item.id)}?colour=${encodeURIComponent(item.colour || '')}&size=${encodeURIComponent(item.size || '')}`;
                    return `
                    <div class="py-4 first:pt-0 last:pb-0 flex items-start justify-between gap-4 cart-item ${isUnavail ? 'opacity-90' : ''}" data-id="${item.id}" data-size="${item.size}" data-colour="${item.colour}" data-variant-id="${variantId}">
                      <div class="flex items-start gap-3.5 min-w-0">
                        <a href="${productHref}" class="w-16 h-20 rounded-lg overflow-hidden shrink-0 border border-zinc-200 bg-zinc-50 block">
                          ${
                            item.image || (item.images && item.images[0])
                              ? `<img src="${item.image || item.images[0]}" alt="${item.name}" class="w-full h-full object-cover" />`
                              : makePlaceholderSVG(item.name, item.mode)
                          }
                        </a>
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <a href="${productHref}" class="text-xs sm:text-sm font-bold text-zinc-950 truncate font-headline hover:underline no-underline">${item.name}</a>
                            ${isUnavail ? `<span class="px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10px] font-bold uppercase">${entry.badge}</span>` : ''}
                          </div>
                          <p class="text-xs text-zinc-400 mb-2">${item.colour} · Size ${item.size} · Qty ${item.quantity || 1}</p>
                          ${isUnavail ? `<p class="text-[11px] text-red-600 mb-2">${entry.reason}</p>` : ''}
                          <div class="flex flex-wrap items-center gap-2">
                            ${!isUnavail ? `
                              <div class="flex items-center border border-zinc-200 rounded-full bg-zinc-50 px-2 py-0.5 w-max text-xs">
                                <button class="cart-qty-minus px-1 text-zinc-700 hover:text-black font-bold cursor-pointer" aria-label="Decrease quantity" ${(item.quantity || 1) <= 1 ? 'disabled' : ''}>−</button>
                                <span class="qty-value px-2 font-bold font-headline">${item.quantity || 1}</span>
                                <button class="cart-qty-plus px-1 text-zinc-700 hover:text-black font-bold cursor-pointer" aria-label="Increase quantity">+</button>
                              </div>
                            ` : `
                              ${isNotified ? `
                                <span class="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">Notification on</span>
                                <button class="cart-restock-btn text-[11px] font-bold underline text-zinc-600 hover:text-black cursor-pointer" data-action="off" data-variant-id="${variantId}">Turn off notification</button>
                              ` : `
                                <button class="cart-restock-btn px-3 py-1 rounded-full border border-zinc-300 text-[11px] font-bold text-zinc-800 hover:border-black cursor-pointer" data-action="on" data-variant-id="${variantId}">Notify me when back in stock</button>
                              `}
                            `}
                          </div>
                        </div>
                      </div>

                      <div class="text-right shrink-0">
                        <p class="text-xs sm:text-sm font-bold ${isUnavail ? 'text-zinc-400 line-through' : 'text-zinc-950'} font-headline mb-2">${formatCurrency(item.price * (item.quantity || 1))}</p>
                        <button class="cart-item__remove text-xs text-zinc-400 hover:text-red-600 underline cursor-pointer" aria-label="Remove ${item.name}">Remove</button>
                      </div>
                    </div>
                  `;
                  }).join('')}
                </div>
              </div>

              <div class="lg:col-span-4">
                <div class="bg-white rounded-xl border border-zinc-200 p-5 sm:p-6 sticky top-28 shadow-2xs">
                  <h2 class="font-headline text-sm font-bold uppercase tracking-wider text-zinc-950 mb-4 pb-2 border-b border-zinc-100">Order Summary</h2>
                  <div class="space-y-2 text-xs text-zinc-600 mb-4">
                    <div class="flex justify-between">
                      <span>Available Items Subtotal</span>
                      <span class="text-zinc-950 font-bold font-headline">${formatCurrency(availableTotal)}</span>
                    </div>
                    <div class="flex justify-between">
                      <span>Shipping (DTDC / Standard Courier)</span>
                      <span class="text-zinc-700 font-semibold text-[11px]">Pending · Confirmed on WhatsApp</span>
                    </div>
                  </div>
                  <div class="flex justify-between items-baseline pt-3 border-t border-zinc-200 mb-6">
                    <span class="font-headline text-sm uppercase font-bold text-zinc-950">Checkout Subtotal</span>
                    <span class="font-headline text-xl font-bold text-zinc-950">${formatCurrency(availableTotal)}</span>
                  </div>
                  ${lookupFailed ? `
                    <button id="cart-retry-btn-side" class="w-full py-3.5 rounded-full bg-amber-600 text-white text-xs font-bold uppercase font-headline tracking-wider cursor-pointer">Couldn’t check availability · Retry</button>
                  ` : allUnavailable ? `
                    <button disabled class="w-full py-3.5 rounded-full bg-zinc-200 text-zinc-500 text-xs font-bold uppercase font-headline tracking-wider cursor-not-allowed">No Available Items to Checkout</button>
                  ` : hasMixed ? `
                    <button id="cart-checkout-available-btn" class="w-full py-3.5 rounded-full bg-black text-white text-xs font-bold uppercase font-headline tracking-wider hover:bg-zinc-800 transition-colors cursor-pointer shadow-md">Checkout Available Items Only</button>
                  ` : `
                    <button id="cart-checkout-btn" class="w-full py-3.5 rounded-full bg-black text-white text-xs font-bold uppercase font-headline tracking-wider hover:bg-zinc-800 transition-colors flex items-center justify-center gap-2 shadow-md cursor-pointer">
                      <span>Proceed to Checkout</span>
                      <span class="material-symbols-outlined text-[16px]">arrow_forward</span>
                    </button>
                  `}
                  <a href="#collection" class="block text-center text-xs font-bold uppercase text-zinc-500 hover:text-black underline mt-3 font-headline no-underline">Continue Shopping</a>
                </div>
              </div>
            </div>
          `
      }

      <section class="mt-16 pt-12 border-t border-zinc-200">
        <div class="flex items-center justify-between mb-6">
          <div>
            <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400 font-headline mb-0.5">COMPLETE YOUR DROP</p>
            <h2 class="font-headline text-2xl font-extrabold uppercase text-zinc-950 tracking-tight">You May Also Like</h2>
          </div>
          <a href="#collection" class="text-xs font-bold uppercase tracking-wider text-black underline font-headline hover:text-zinc-600">View All</a>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4" id="cart-recommendations-grid"></div>
      </section>
    `;

    const recGrid = page.querySelector('#cart-recommendations-grid');
    if (recGrid) {
      displayedRecommendations.forEach((p) => recGrid.appendChild(createProductCard(p)));
    }

    page.querySelector('#cart-retry-availability')?.addEventListener('click', syncAvailability);
    page.querySelector('#cart-retry-btn-side')?.addEventListener('click', syncAvailability);

    async function handleProceedCheckout(onlyAvailable = false) {
      const fresh = await refreshCartAvailability(getCart());
      if (!fresh.ok) {
        availabilityState = { loading: false, ...fresh };
        buildPage();
        showToast('Couldn’t check availability · Please retry.', 'error');
        return;
      }
      if (fresh.availableItems.length === 0) {
        availabilityState = { loading: false, ...fresh };
        buildPage();
        showToast('All items in your bag are currently unavailable.', 'error');
        return;
      }
      if (fresh.unavailableItems.length > 0 && !onlyAvailable) {
        availabilityState = { loading: false, ...fresh };
        buildPage();
        showToast('Some items are unavailable. Confirm "Checkout Available Items Only" to proceed.', 'info');
        return;
      }
      try {
        if (onlyAvailable) sessionStorage.setItem('bear_checkout_only_available', '1');
        else sessionStorage.removeItem('bear_checkout_only_available');
      } catch {}

      if (!hasAuth()) {
        try { sessionStorage.setItem('bear_post_auth_redirect', '#checkout'); } catch {}
        showToast('Sign in or create an account to complete checkout.', 'info');
        window.location.hash = '#auth?redirect=checkout';
        return;
      }
      window.location.hash = '#checkout';
    }

    page.querySelector('#cart-checkout-btn')?.addEventListener('click', () => handleProceedCheckout(false));
    page.querySelector('#cart-checkout-available-btn')?.addEventListener('click', () => {
      if (window.confirm(`Proceed to checkout with only the ${availableItems.length} available item(s)? Unavailable items will remain in your bag.`)) {
        handleProceedCheckout(true);
      }
    });

    page.querySelectorAll('.cart-restock-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const variantId = btn.dataset.variantId;
        const action = btn.dataset.action;
        if (!hasAuth()) {
          try { sessionStorage.setItem('bear_post_auth_redirect', '#cart'); } catch {}
          showToast('Sign in to save restock alerts for your account.', 'info');
          window.location.hash = '#auth?redirect=cart';
          return;
        }
        if (!variantId) {
          showToast('Exact variant unavailable for restock alerts.', 'error');
          return;
        }
        btn.disabled = true;
        try {
          if (action === 'off') {
            await disableRestockAlert(variantId);
            restockSet.delete(variantId);
            showToast('Restock notification turned off.', 'info');
          } else {
            await enableRestockAlert(variantId);
            restockSet.add(variantId);
            showToast('Notification on — we will email your account when back in stock.', 'success');
          }
          buildPage();
        } catch (err) {
          showToast(err.message || 'Could not update restock alert.', 'error');
          btn.disabled = false;
        }
      });
    });

    page.querySelectorAll('.cart-qty-minus').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.cart-item');
        const qty = parseInt(row.querySelector('.qty-value').textContent) - 1;
        updateCartQty(row.dataset.id, row.dataset.size, row.dataset.colour, qty);
      });
    });
    page.querySelectorAll('.cart-qty-plus').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.cart-item');
        const qty = parseInt(row.querySelector('.qty-value').textContent) + 1;
        updateCartQty(row.dataset.id, row.dataset.size, row.dataset.colour, qty);
      });
    });
    page.querySelectorAll('.cart-item__remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.cart-item');
        removeFromCart(row.dataset.id, row.dataset.size, row.dataset.colour);
      });
    });
  }

  buildPage();
  syncAvailability();
  container.innerHTML = '';
  container.appendChild(page);

  const onFocus = () => syncAvailability();
  const onVis = () => { if (!document.hidden) syncAvailability(); };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVis);

  const unsub = subscribe(() => buildPage());
  return () => {
    unsub();
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVis);
  };
}

export default { render };
