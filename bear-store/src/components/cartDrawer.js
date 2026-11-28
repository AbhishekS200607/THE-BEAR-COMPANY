import { getCart, getCartTotal, removeFromCart, updateCartQty, subscribe, setState, getMode } from '../state/store.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { trapFocus, releaseFocus } from '../utils/accessibility.js';
import { renderEmptyIllustration } from './emptyState.js';
import { getAllActiveProducts } from '../services/productService.js';
import { addItem } from '../services/cartService.js';
import { showToast } from './toast.js';
import { hasAuth } from '../services/accountService.js';
import {
  refreshCartAvailability,
  fetchMyRestockAlerts,
  enableRestockAlert,
  disableRestockAlert,
} from '../services/cartAvailabilityService.js';

let drawer = null;
let overlay = null;
let previousFocus = null;
let releaseTrap = null;

// Touch tracking for swipe-to-close gesture (Item 19)
let touchStartX = 0;
let touchStartY = 0;
let touchCurrentX = 0;

function makePlaceholderSVG(name, mode = 'bear') {
  const bg = mode === 'sow' ? '#EFE7DF' : '#F0F0EE';
  const text = mode === 'sow' ? '#8A625B' : '#777777';
  const init = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return `<svg viewBox="0 0 80 96" xmlns="http://www.w3.org/2000/svg" class="w-full h-full"><rect width="80" height="96" fill="${bg}"/><text x="40" y="52" font-family="'Space Grotesk', system-ui" font-size="22" font-weight="700" fill="${text}" text-anchor="middle" dominant-baseline="middle" opacity="0.4">${init}</text></svg>`;
}

export function mount(container) {
  // Backdrop
  overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 bg-black/50 backdrop-blur-sm z-50 opacity-0 pointer-events-none transition-opacity duration-300';
  overlay.id = 'cart-overlay';
  overlay.addEventListener('click', close);

  drawer = document.createElement('aside');
  drawer.className = 'fixed top-0 right-0 bottom-0 w-full max-w-md bg-white z-50 shadow-2xl flex flex-col transform translate-x-full transition-transform duration-300 ease-out border-l border-zinc-200 select-none';
  drawer.id = 'cart-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-labelledby', 'cart-drawer-title');
  drawer.setAttribute('aria-hidden', 'true');

  let activeProducts = [];
  let availabilityState = { loading: false, ok: true, items: [], availableItems: [], unavailableItems: [] };
  let restockSet = new Set();

  async function syncAvailability() {
    const cart = getCart();
    if (cart.length === 0) {
      availabilityState = { loading: false, ok: true, items: [], availableItems: [], unavailableItems: [] };
      render();
      return;
    }
    const [avail, alerts, products] = await Promise.all([
      refreshCartAvailability(cart),
      fetchMyRestockAlerts(),
      getAllActiveProducts().catch(() => []),
    ]);
    activeProducts = products || activeProducts;
    restockSet = alerts;
    availabilityState = { loading: false, ...avail };
    if (drawer.getAttribute('aria-hidden') === 'false') render();
  }

  getAllActiveProducts().then((list) => {
    activeProducts = list || [];
    render();
  }).catch(() => {});

  function render() {
    const cart = getCart();
    const mode = getMode();
    const itemCount = cart.reduce((s, i) => s + (i.quantity || 1), 0);
    const availMap = new Map(
      availabilityState.items.map((e) => [`${e.item.id}::${e.item.size}::${e.item.colour}`, e])
    );
    const availableItems = availabilityState.ok ? availabilityState.availableItems.map((e) => e.item) : cart;
    const unavailableEntries = availabilityState.ok ? availabilityState.unavailableItems : [];
    const total = (availableItems.length > 0 || unavailableEntries.length > 0)
      ? availableItems.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 1), 0)
      : getCartTotal();
    const hasMixed = availableItems.length > 0 && unavailableEntries.length > 0;
    const allUnavailable = cart.length > 0 && availabilityState.ok && availableItems.length === 0 && unavailableEntries.length > 0;
    const lookupFailed = cart.length > 0 && !availabilityState.ok;

    // Filter recommended in-stock products from active live catalogue (exclude Out of Stock & Coming Soon)
    const isProductInStock = (p) =>
      Boolean(p && !p.isComingSoon && !p.isStockout && Array.isArray(p.sizes) && p.sizes.some((s) => s.available));

    const cartProductIds = new Set(cart.map((i) => i.id));
    let recommendations = activeProducts.filter((p) => isProductInStock(p) && p.mode === mode && !cartProductIds.has(p.id));
    if (recommendations.length < 3) {
      const extra = activeProducts.filter(
        (p) => isProductInStock(p) && !cartProductIds.has(p.id) && !recommendations.some((r) => r.id === p.id)
      );
      recommendations = [...recommendations, ...extra];
    }
    const displayedRecommendations = recommendations.slice(0, 3);

    drawer.innerHTML = `
      <!-- Drawer Header -->
      <div class="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <svg class="w-5 h-5 text-zinc-950" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line><path d="M16 10a4 4 0 0 1-8 0"></path></svg>
          <h2 class="font-headline text-base font-extrabold uppercase tracking-tight text-zinc-950" id="cart-drawer-title">
            Your Bag (${itemCount})
          </h2>
        </div>
        <button class="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-black hover:bg-zinc-100 transition-colors cursor-pointer" id="cart-close-btn" aria-label="Close cart">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>

      <!-- Shipping Info Banner -->
      ${
        cart.length > 0
          ? `
          <div class="px-5 py-2.5 bg-zinc-50 border-b border-zinc-100 text-[11px] text-zinc-600 leading-snug">
            We ship through standard courier partners such as DTDC. Delivery availability, shipping charges, and estimated timing are confirmed on WhatsApp.
          </div>
        `
          : ''
      }

      <!-- Drawer Body -->
      <div class="flex-1 overflow-y-auto p-4 sm:p-5 no-scrollbar">
        ${
          cart.length === 0
            ? `<div class="py-12 text-center">
                ${renderEmptyIllustration('bag')}
                <h3 class="font-headline text-base font-extrabold uppercase text-zinc-950 mb-1">Your Bag Is Empty</h3>
                <p class="text-xs text-zinc-500 mb-6 max-w-xs mx-auto">Explore high-performance garments engineered for discipline and daily training.</p>
                <button class="px-6 py-2.5 rounded-full bg-black text-white font-headline text-xs uppercase font-bold tracking-wider hover:bg-zinc-800 transition-colors cursor-pointer shadow-sm" id="cart-shop-btn">
                  Explore Collection
                </button>
              </div>`
            : `<div class="flex flex-col divide-y divide-zinc-100">
                ${lookupFailed ? `
                  <div class="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center justify-between gap-2">
                    <span>Couldn’t check availability</span>
                    <button id="drawer-retry-avail" class="px-2.5 py-1 rounded-full bg-amber-900 text-white font-bold uppercase text-[10px] cursor-pointer">Retry</button>
                  </div>
                ` : ''}
                ${cart
                  .map((item) => {
                    const img = item.image || (item.images && item.images[0]) || '';
                    const entry = availMap.get(`${item.id}::${item.size}::${item.colour}`);
                    const isUnavail = entry && !entry.available;
                    const variantId = entry?.variantId || item.variantId || '';
                    const isNotified = variantId && restockSet.has(variantId);
                    const productHref = `#product/${encodeURIComponent(entry?.productSlug || item.slug || item.id)}?colour=${encodeURIComponent(item.colour || '')}&size=${encodeURIComponent(item.size || '')}`;
                    return `
                    <div class="py-3.5 flex gap-3 items-start" data-cart-row>
                      <a href="${productHref}" class="drawer-item-link w-16 h-20 rounded-lg bg-zinc-100 overflow-hidden shrink-0 border border-zinc-200 block">
                        ${img ? `<img src="${img}" alt="${item.name}" class="w-full h-full object-cover" />` : makePlaceholderSVG(item.name, item.mode)}
                      </a>
                      <div class="flex-1 min-w-0">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <a href="${productHref}" class="drawer-item-link text-xs font-bold text-zinc-950 truncate font-headline hover:underline no-underline">${item.name}</a>
                          ${isUnavail ? `<span class="px-1.5 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-[9px] font-bold uppercase">${entry.badge}</span>` : ''}
                        </div>
                        <p class="text-[11px] text-zinc-400 mb-2">${item.colour} • Size ${item.size} • Qty ${item.quantity}</p>
                        ${isUnavail ? `
                          <div class="flex flex-wrap items-center gap-2">
                            ${isNotified ? `
                              <span class="text-[10px] font-bold text-emerald-700">Notification on</span>
                              <button class="drawer-restock-btn text-[10px] underline text-zinc-600 cursor-pointer" data-action="off" data-variant-id="${variantId}">Turn off notification</button>
                            ` : `
                              <button class="drawer-restock-btn px-2.5 py-1 rounded-full border border-zinc-300 text-[10px] font-bold text-zinc-800 cursor-pointer" data-action="on" data-variant-id="${variantId}">Notify me when back in stock</button>
                            `}
                          </div>
                        ` : `
                          <div class="flex items-center justify-between">
                            <div class="flex items-center border border-zinc-200 rounded-full px-2 py-0.5 bg-zinc-50 text-xs">
                              <button class="cart-qty-btn px-1 text-zinc-700 hover:text-black font-bold cursor-pointer" data-action="dec" data-id="${item.id}" data-size="${item.size}" data-colour="${item.colour}">-</button>
                              <span class="px-2 font-bold font-headline">${item.quantity}</span>
                              <button class="cart-qty-btn px-1 text-zinc-700 hover:text-black font-bold cursor-pointer" data-action="inc" data-id="${item.id}" data-size="${item.size}" data-colour="${item.colour}">+</button>
                            </div>
                            <span class="text-xs font-bold text-zinc-950 font-headline">${formatCurrency(item.price * item.quantity)}</span>
                          </div>
                        `}
                      </div>
                      <button class="cart-remove-btn text-zinc-300 hover:text-red-600 p-1 transition-colors cursor-pointer" data-id="${item.id}" data-size="${item.size}" data-colour="${item.colour}" title="Remove item">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                      </button>
                    </div>
                  `;
                  })
                  .join('')}
              </div>`
        }

        <!-- Compact "You May Also Like" Strip in Cart Drawer -->
        ${
          displayedRecommendations.length > 0
            ? `
            <div class="mt-6 pt-5 border-t border-zinc-100">
              <div class="flex items-center justify-between mb-3">
                <span class="text-[11px] font-bold uppercase tracking-wider text-zinc-500 font-headline">You May Also Like</span>
                <span class="text-[10px] text-zinc-400 font-medium">Quick Add</span>
              </div>
              <div class="grid grid-cols-3 gap-2">
                ${displayedRecommendations
                  .map((p) => {
                    const img = p.images?.[0] || p.image || '';
                    return `
                    <div class="p-2 rounded-xl bg-zinc-50 border border-zinc-200/80 flex flex-col justify-between">
                      <div>
                        <div class="aspect-[4/5] rounded-lg overflow-hidden bg-zinc-100 mb-1.5 border border-zinc-200">
                          ${img ? `<img src="${img}" alt="${p.name}" class="w-full h-full object-cover" />` : ''}
                        </div>
                        <p class="text-[10px] font-bold text-zinc-950 truncate font-headline leading-tight">${p.name}</p>
                        <p class="text-[10px] font-bold text-zinc-600 font-headline mb-2">${formatCurrency(p.price)}</p>
                      </div>
                      <button class="drawer-rec-add-btn w-full py-1 rounded-md bg-black text-white text-[9px] font-bold uppercase font-headline tracking-wider hover:bg-zinc-800 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-0.5" data-id="${p.id}">
                        <span>+ Add</span>
                      </button>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            </div>
          `
            : ''
        }
      </div>

      <!-- Drawer Footer -->
      ${
        cart.length > 0
          ? `<div class="p-4 sm:p-5 border-t border-zinc-100 bg-zinc-50">
              <div class="flex justify-between text-xs text-zinc-600 mb-1 font-headline">
                <span>Items Subtotal</span>
                <span class="text-zinc-950 font-bold font-headline">${formatCurrency(total)}</span>
              </div>
              <div class="flex justify-between text-xs text-zinc-600 mb-4">
                <span>Shipping (DTDC / Standard Courier)</span>
                <span class="text-zinc-700 font-semibold text-[11px]">Confirmed on WhatsApp</span>
              </div>
              ${lookupFailed ? `
                <button id="drawer-retry-footer" class="w-full py-3.5 px-6 rounded-full bg-amber-600 text-white font-headline text-xs font-bold uppercase tracking-wider cursor-pointer">Couldn’t check availability · Retry</button>
              ` : allUnavailable ? `
                <button disabled class="w-full py-3.5 px-6 rounded-full bg-zinc-200 text-zinc-500 font-headline text-xs font-bold uppercase tracking-wider cursor-not-allowed">No Available Items</button>
              ` : `
                <button id="cart-proceed-btn" class="w-full py-3.5 px-6 rounded-full bg-black hover:bg-zinc-800 text-white font-headline text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg active:scale-98 transition-all cursor-pointer">
                  <span>${hasMixed ? 'CHECKOUT AVAILABLE ITEMS ONLY' : 'PROCEED TO CHECKOUT'}</span>
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                </button>
              `}
            </div>`
          : ''
      }
    `;

    // Attach listeners
    drawer.querySelector('#cart-close-btn')?.addEventListener('click', close);
    drawer.querySelector('#cart-shop-btn')?.addEventListener('click', () => {
      close();
      window.location.hash = '#collection';
    });
    drawer.querySelector('#drawer-retry-avail')?.addEventListener('click', syncAvailability);
    drawer.querySelector('#drawer-retry-footer')?.addEventListener('click', syncAvailability);
    drawer.querySelectorAll('.drawer-item-link').forEach((a) => a.addEventListener('click', close));
    drawer.querySelectorAll('.drawer-restock-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const variantId = btn.dataset.variantId;
        const action = btn.dataset.action;
        if (!hasAuth()) {
          close();
          try { sessionStorage.setItem('bear_post_auth_redirect', '#cart'); } catch {}
          showToast('Sign in to save restock alerts.', 'info');
          window.location.hash = '#auth?redirect=cart';
          return;
        }
        if (!variantId) return;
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
          render();
        } catch (err) {
          showToast(err.message || 'Could not update restock alert.', 'error');
          btn.disabled = false;
        }
      });
    });

    drawer.querySelector('#cart-proceed-btn')?.addEventListener('click', async () => {
      const fresh = await refreshCartAvailability(getCart());
      if (!fresh.ok) {
        availabilityState = { loading: false, ...fresh };
        render();
        showToast('Couldn’t check availability · Please retry.', 'error');
        return;
      }
      if (fresh.availableItems.length === 0) {
        availabilityState = { loading: false, ...fresh };
        render();
        showToast('All items in your bag are currently unavailable.', 'error');
        return;
      }
      if (fresh.unavailableItems.length > 0) {
        if (!window.confirm(`Some items are unavailable. Checkout only the ${fresh.availableItems.length} available item(s)? Unavailable items will stay in your bag.`)) {
          return;
        }
        try { sessionStorage.setItem('bear_checkout_only_available', '1'); } catch {}
      } else {
        try { sessionStorage.removeItem('bear_checkout_only_available'); } catch {}
      }
      close();
      if (!hasAuth()) {
        try { sessionStorage.setItem('bear_post_auth_redirect', '#checkout'); } catch {}
        showToast('Sign in or create an account to complete checkout.', 'info');
        window.location.hash = '#auth?redirect=checkout';
        return;
      }
      window.location.hash = '#checkout';
    });

    drawer.querySelectorAll('.cart-qty-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const size = btn.dataset.size;
        const colour = btn.dataset.colour;
        const action = btn.dataset.action;
        const item = cart.find((i) => i.id === id && i.size === size && i.colour === colour);
        if (item) {
          const newQty = action === 'inc' ? item.quantity + 1 : item.quantity - 1;
          updateCartQty(id, size, colour, newQty);
        }
      });
    });

    drawer.querySelectorAll('.cart-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const size = btn.dataset.size;
        const colour = btn.dataset.colour;
        const row = btn.closest('[data-cart-row]');
        if (row) {
          row.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
          row.style.opacity = '0';
          row.style.transform = 'translateX(20px)';
          setTimeout(() => removeFromCart(id, size, colour), 200);
        } else {
          removeFromCart(id, size, colour);
        }
      });
    });

    // Quick add from drawer recommendations
    drawer.querySelectorAll('.drawer-rec-add-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pId = btn.dataset.id;
        const targetProduct = activeProducts.find((p) => p.id === pId);
        if (!targetProduct) return;
        const sizeObj = targetProduct.sizes?.find((s) => s.available);
        if (targetProduct.isStockout || targetProduct.isComingSoon || !sizeObj) {
          showToast('This item is currently out of stock.', 'error');
          return;
        }
        const colour = targetProduct.colours?.[0]?.name || 'Standard';
        addItem(targetProduct, colour, sizeObj.size, 1);
        showToast(`Added ${targetProduct.name} to bag!`, 'success');
      });
    });
  }

  function open() {
    previousFocus = document.activeElement;
    drawer.setAttribute('aria-hidden', 'false');
    render();
    overlay.classList.remove('opacity-0', 'pointer-events-none');
    drawer.classList.remove('translate-x-full');
    drawer.style.transform = '';
    drawer.style.willChange = 'transform';
    document.body.classList.add('overflow-hidden');
    releaseTrap = trapFocus(drawer);
    syncAvailability();
    // Animate free-shipping progress bar fill from 0
    const bar = drawer.querySelector('.h-full.bg-black.rounded-full');
    if (bar) {
      const target = bar.style.width;
      bar.style.width = '0%';
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = target; }));
    }
  }

  function close() {
    drawer.classList.add('translate-x-full');
    overlay.classList.add('opacity-0', 'pointer-events-none');
    drawer.style.transform = '';
    drawer.style.willChange = 'auto';
    document.body.classList.remove('overflow-hidden');
    drawer.setAttribute('aria-hidden', 'true');
    if (releaseTrap) releaseTrap();
    setTimeout(() => releaseFocus(previousFocus), 300);
    setState({ cartOpen: false });
  }

  // Mobile Swipe Gesture Event Listeners (Item 19)
  drawer.addEventListener(
    'touchstart',
    (e) => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchCurrentX = touchStartX;
    },
    { passive: true }
  );

  drawer.addEventListener(
    'touchmove',
    (e) => {
      touchCurrentX = e.touches[0].clientX;
      const deltaX = touchCurrentX - touchStartX;
      const deltaY = Math.abs(e.touches[0].clientY - touchStartY);

      // Horizontal swipe to right (closing direction)
      if (deltaX > 0 && deltaX > deltaY) {
        drawer.style.transform = `translateX(${deltaX}px)`;
      }
    },
    { passive: true }
  );

  drawer.addEventListener('touchend', () => {
    const deltaX = touchCurrentX - touchStartX;
    if (deltaX > 75) {
      close();
    } else {
      // Snap back
      drawer.style.transform = '';
    }
  });

  drawer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  subscribe((state) => {
    if (state.cartOpen && drawer.getAttribute('aria-hidden') === 'true') open();
    if (!state.cartOpen && drawer.getAttribute('aria-hidden') === 'false') close();
    if (drawer.getAttribute('aria-hidden') === 'false') render();
  });

  window.addEventListener('focus', () => {
    if (drawer.getAttribute('aria-hidden') === 'false') syncAvailability();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && drawer.getAttribute('aria-hidden') === 'false') syncAvailability();
  });

  container.appendChild(overlay);
  container.appendChild(drawer);
}

export default { mount };
