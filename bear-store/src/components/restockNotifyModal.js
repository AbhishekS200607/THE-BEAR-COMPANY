/**
 * Back-in-Stock / Restock Notification Modal
 * Captures user contact for restock alerts when unavailable sizes are tapped.
 */

import { showToast } from './toast.js';
import { enableRestockAlert, disableRestockAlert, fetchMyRestockAlerts } from '../services/cartAvailabilityService.js';
import { hasAuth } from '../services/accountService.js';

export async function openRestockModal({ product, size, colour = '', variantId = null, onChanged = null }) {
  if (!hasAuth()) {
    try { sessionStorage.setItem('bear_post_auth_redirect', window.location.hash || '#cart'); } catch {}
    showToast('Sign in to turn on back-in-stock email alerts.', 'info');
    window.location.hash = '#auth?redirect=cart';
    return;
  }

  if (!variantId) {
    showToast('Select a valid colour and size to enable restock alerts.', 'error');
    return;
  }

  const activeSet = await fetchMyRestockAlerts();
  let isSubscribed = activeSet.has(variantId);

  const existing = document.getElementById('restock-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'restock-modal';
  modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs transition-opacity duration-200';

  const img = product.images?.[0] || product.image || '';

  function renderModal() {
    modal.innerHTML = `
      <div class="bg-white rounded-2xl w-full max-w-md p-6 sm:p-7 shadow-2xl relative border border-zinc-200 animate-in fade-in zoom-in-95 duration-200">
        <button id="rm-close-btn" class="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-black hover:bg-zinc-100 transition-colors" aria-label="Close">
          <span class="material-symbols-outlined text-[20px]">close</span>
        </button>

        <div class="flex items-center gap-2 mb-2 text-zinc-950">
          <span class="material-symbols-outlined text-amber-600">notifications_active</span>
          <h2 class="font-headline text-base font-extrabold uppercase tracking-tight">Back In Stock Alert</h2>
        </div>

        <div class="flex items-center gap-3 p-3 bg-zinc-50 rounded-xl border border-zinc-200 mb-4">
          ${img ? `<img src="${img}" alt="${product.name}" class="w-12 h-14 object-cover rounded-lg shrink-0 border border-zinc-200" />` : ''}
          <div class="min-w-0">
            <p class="text-xs font-bold text-zinc-900 truncate">${product.name}</p>
            <p class="text-[11px] text-zinc-500 font-medium">${colour ? `${colour} · ` : ''}Size <strong class="text-zinc-900">${size}</strong></p>
          </div>
        </div>

        <p class="text-xs text-zinc-600 mb-4 leading-relaxed">
          ${isSubscribed
            ? 'Notification on — we will email your signed-in account as soon as this exact colour and size returns to regular stock.'
            : 'We will send a one-time email to your signed-in account as soon as this exact colour and size is restocked for regular sale.'}
        </p>

        <button id="rm-toggle-btn" type="button" class="w-full py-3 px-4 rounded-full ${isSubscribed ? 'border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50' : 'bg-black text-white hover:bg-zinc-800'} font-headline text-xs font-bold uppercase tracking-wider transition-all shadow-sm cursor-pointer flex items-center justify-center gap-2">
          <span class="material-symbols-outlined text-[18px]">${isSubscribed ? 'notifications_off' : 'notifications'}</span>
          <span>${isSubscribed ? 'Turn off notification' : 'Notify me when back in stock'}</span>
        </button>
      </div>
    `;

    modal.querySelector('#rm-close-btn')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#rm-toggle-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        if (isSubscribed) {
          await disableRestockAlert(variantId);
          isSubscribed = false;
          showToast('Restock notification turned off.', 'info');
        } else {
          await enableRestockAlert(variantId);
          isSubscribed = true;
          showToast('Notification on — you will be emailed when this variant is back in stock.', 'success');
        }
        renderModal();
        if (typeof onChanged === 'function') onChanged(isSubscribed);
      } catch (err) {
        showToast(err.message || 'Could not update notification.', 'error');
        btn.disabled = false;
      }
    });
  }

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });

  renderModal();
  document.body.appendChild(modal);
}

export default { openRestockModal };

