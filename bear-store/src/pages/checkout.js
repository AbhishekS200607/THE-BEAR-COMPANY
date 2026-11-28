import { getCart, getCartTotal, setState, getMode } from '../state/store.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { submitOrder, generateWhatsAppMessage } from '../services/checkoutService.js';
import { lookupPincodes } from '../services/pincodeLookupService.js';
import { getCatalogStatus } from '../services/productService.js';
import { refreshCartAvailability } from '../services/cartAvailabilityService.js';
import { confirmOrder, cancelOrder, requestCancellation, getDemoAddresses, addAddress, hasAuth } from '../services/accountService.js';
import { showToast } from '../components/toast.js';
import { createSlideToConfirm } from '../components/slideToConfirm.js';
import { triggerOrderConfetti } from '../utils/animations.js';
import { API_V1 } from '../config/api.js';
import { get } from '../utils/storage.js';

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi', 'Jammu & Kashmir', 'Ladakh',
  'Chandigarh', 'Puducherry'
];


export async function render(container) {
  if (!hasAuth()) {
    try { sessionStorage.setItem('bear_post_auth_redirect', '#checkout'); } catch {}
    showToast('Please sign in or create an account to continue to checkout.', 'info');
    window.location.hash = '#auth?redirect=checkout';
    return;
  }

  let cart = getCart();
  const availCheck = await refreshCartAvailability(cart);
  if (availCheck.ok && availCheck.unavailableItems.length > 0) {
    let onlyAvail = false;
    try { onlyAvail = sessionStorage.getItem('bear_checkout_only_available') === '1'; } catch {}
    if (onlyAvail && availCheck.availableItems.length > 0) {
      cart = availCheck.availableItems.map((e) => e.item);
    } else {
      showToast('Some items in your bag are unavailable. Please review your bag.', 'info');
      window.location.hash = '#cart';
      return;
    }
  }
  const subtotal = cart.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 1), 0);
  const mode = getMode();

  let activeCoupon = null;
  let discountAmount = 0;
  let grandTotal = subtotal;

  // Render checkout form immediately; hydrate saved addresses asynchronously without overwriting typed fields
  let savedAddresses = [];
  const defaultAddr = null;
  const authSession = get('bear_auth_session');
  const userEmail = authSession?.user?.email || '';

  const page = document.createElement('div');
  page.className = 'w-full flex flex-col pt-20 md:pt-24 pb-32 md:pb-16';

  if (cart.length === 0) {
    page.innerHTML = `
      <div class="max-w-[1360px] mx-auto px-4 md:px-gutter-desktop py-24 text-center">
        <span class="material-symbols-outlined text-6xl text-zinc-300 mb-4">shopping_bag</span>
        <h1 class="font-headline text-2xl md:text-3xl font-extrabold uppercase text-zinc-950 mb-2">Your Bag Is Empty</h1>
        <p class="text-sm text-zinc-500 mb-6">Add pieces to your bag before proceeding to checkout.</p>
        <a href="#collection" class="inline-block px-8 py-3 rounded-full bg-black text-white text-xs uppercase font-bold font-headline no-underline shadow-sm">
          Explore Collection
        </a>
      </div>
    `;
    container.innerHTML = '';
    container.appendChild(page);
    return;
  }

  page.innerHTML = `
    <div class="max-w-[1360px] mx-auto px-4 sm:px-6 md:px-gutter-desktop py-4 sm:py-8 w-full">
      <!-- Back Navigation Header -->
      <div class="mb-4 flex items-center gap-2">
        <a href="#cart" class="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-500 hover:text-black transition-colors no-underline">
          <span class="material-symbols-outlined text-[16px]">arrow_back</span>
          <span>Back to Bag</span>
        </a>
      </div>

      <div class="mb-6 md:mb-8">
        <p class="font-headline text-xs font-bold uppercase tracking-wider text-zinc-400 mb-1">FINAL STEP</p>
        <h1 class="font-headline text-2xl md:text-3xl font-extrabold uppercase text-zinc-950 tracking-tight">Express Checkout</h1>
        ${getCatalogStatus().isStale ? `
          <div class="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
            Showing cached catalogue data due to a temporary connection issue. Live stock and pricing will be re-validated before your order is placed.
          </div>
        ` : ''}
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <!-- LEFT: Delivery Details Form (7 Cols) -->
        <div class="lg:col-span-7 bg-white p-5 sm:p-space-lg rounded-xl border border-zinc-200/80 shadow-xs">
          <div class="flex items-center justify-between pb-3 mb-4 border-b border-zinc-100">
            <h2 class="font-headline text-sm uppercase tracking-wider font-bold text-zinc-950 flex items-center gap-2">
              <span class="material-symbols-outlined text-[18px]">local_shipping</span>
              <span>Delivery Address</span>
            </h2>
            <button type="button" id="toggle-new-addr-btn" class="hidden text-xs font-bold text-zinc-600 hover:text-black underline cursor-pointer font-headline uppercase tracking-wider">
              + New Address
            </button>
          </div>

          <div id="saved-addresses-wrapper" class="hidden mb-5 pb-5 border-b border-zinc-100">
            <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-2.5 font-headline" id="saved-addresses-heading">
              Use Saved Address
            </p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" id="saved-addresses-grid"></div>
          </div>

          <form id="checkout-address-form" class="flex flex-col gap-4" novalidate>
            <!-- Row 1: Full Legal Name & Email Address -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">Full Legal Name *</label>
                <input 
                  type="text" 
                  id="full-name" 
                  required 
                  placeholder="e.g. Rahul Sharma" 
                  value="${defaultAddr?.fullName || ''}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors"
                />
                <p id="full-name-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>

              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">Email Address (Order &amp; Tracking Updates) *</label>
                <input 
                  type="email" 
                  id="email-address" 
                  required 
                  placeholder="e.g. rahul@example.com" 
                  value="${userEmail}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors"
                />
                <p id="email-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>
            </div>

            <!-- Row 2: Mobile / WhatsApp Number & PIN Code -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">Mobile / WhatsApp Number *</label>
                <input 
                  type="tel" 
                  id="mobile-number" 
                  required 
                  maxlength="10" 
                  placeholder="10-digit mobile number" 
                  value="${defaultAddr?.phone || ''}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black font-mono transition-colors"
                />
                <p id="mobile-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>

              <div class="relative">
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">PIN Code *</label>
                <input 
                  type="text" 
                  id="pin-code" 
                  required 
                  maxlength="6" 
                  inputmode="numeric"
                  autocomplete="postal-code"
                  aria-autocomplete="list"
                  aria-controls="pincode-suggestions"
                  aria-expanded="false"
                  placeholder="Type 6-digit PIN (e.g. 688561)" 
                  value="${defaultAddr?.pincode || ''}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black font-mono transition-colors"
                />
                <div id="pincode-suggestions" role="listbox" aria-label="PIN code suggestions" class="hidden absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-zinc-200 rounded-xl shadow-xl max-h-64 overflow-y-auto divide-y divide-zinc-100"></div>
                <p id="pincode-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>
            </div>

            <!-- Row 2b: Locality / Post Office (with search suggestions) -->
            <div class="relative">
              <div class="flex items-center justify-between mb-1">
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 font-headline">Locality / Post Office</label>
                <span class="text-[10px] text-zinc-400">Type PIN or locality name to search</span>
              </div>
              <input 
                type="text" 
                id="locality" 
                autocomplete="off"
                aria-autocomplete="list"
                aria-controls="locality-suggestions"
                aria-expanded="false"
                placeholder="e.g. Ambalapuzha SO (optional — or search by locality)" 
                value="${defaultAddr?.locality || ''}"
                class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors"
              />
              <div id="locality-suggestions" role="listbox" aria-label="Locality suggestions" class="hidden absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-zinc-200 rounded-xl shadow-xl max-h-64 overflow-y-auto divide-y divide-zinc-100"></div>
            </div>

            <!-- Row 3: Street Address / House No. / Landmark (Preserved on postal selection) -->
            <div>
              <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">House No., Building, Street Address &amp; Landmark *</label>
              <textarea 
                id="address" 
                required 
                rows="2" 
                placeholder="Flat/House no., building, street address, landmark" 
                class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors resize-none"
              >${defaultAddr ? (defaultAddr.line1 + (defaultAddr.line2 ? ', ' + defaultAddr.line2 : '')) : ''}</textarea>
              <p id="address-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
            </div>

            <!-- Row 4: City / Town, District & State -->
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">City / Town *</label>
                <input 
                  type="text" 
                  id="city" 
                  required 
                  placeholder="Enter city or town" 
                  value="${defaultAddr?.city || ''}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors"
                />
                <p id="city-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>

              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">District</label>
                <input 
                  type="text" 
                  id="district" 
                  placeholder="District" 
                  value="${defaultAddr?.district || ''}"
                  class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black transition-colors"
                />
              </div>

              <div>
                <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-600 mb-1 font-headline">State *</label>
                <select id="state" class="w-full px-3.5 py-2.5 rounded-lg border border-zinc-200 text-xs text-zinc-900 focus:outline-none focus:border-black bg-white cursor-pointer transition-colors">
                  <option value="">Select State</option>
                  ${INDIAN_STATES.map((s) => `<option value="${s}" ${s === (defaultAddr?.state || '') ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
                <p id="state-error" class="text-[11px] text-red-600 font-medium mt-1 hidden"></p>
              </div>
            </div>

            <!-- Row 5: Save Address Checkbox -->
            <div class="flex items-center gap-2 pt-1">
              <input 
                type="checkbox" 
                id="save-address-chk" 
                ${savedAddresses.length === 0 ? 'checked' : ''} 
                class="w-4 h-4 rounded border-zinc-300 text-black focus:ring-black cursor-pointer" 
              />
              <label for="save-address-chk" class="text-xs text-zinc-700 font-medium cursor-pointer select-none">
                Save this address to my account for faster checkout
              </label>
            </div>
          </form>

          <div class="mt-6 pt-4 border-t border-zinc-100 flex items-center gap-2 text-xs text-zinc-500" id="checkout-shipping-note">
            <span class="material-symbols-outlined text-zinc-700 text-base">chat</span>
            <span>Delivery availability, charges, and estimated timing will be confirmed on WhatsApp.</span>
          </div>
        </div>

        <!-- RIGHT: Order Summary & Coupon Code & Slide to Confirm (5 Cols) -->
        <aside class="lg:col-span-5 flex flex-col gap-4">
          <div class="bg-white p-5 sm:p-space-lg rounded-xl border border-zinc-200/80 shadow-xs">
            <h2 class="font-headline text-sm uppercase tracking-wider font-bold text-zinc-950 mb-4 pb-2 border-b border-zinc-100">
              Cart Summary (${cart.reduce((s, i) => s + (i.quantity || 1), 0)} items)
            </h2>

            <!-- Items Scrollable Strip -->
            <div class="flex flex-col divide-y divide-zinc-100 max-h-60 overflow-y-auto mb-4 pr-1">
              ${cart
                .map((item) => {
                  const img = item.image || (item.images && item.images[0]) || '';
                  return `
                  <div class="py-2.5 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <div class="w-10 h-12 rounded-lg bg-zinc-100 overflow-hidden shrink-0 border border-zinc-200">
                        ${img ? `<img src="${img}" alt="${item.name}" class="w-full h-full object-cover" />` : ''}
                      </div>
                      <div class="min-w-0">
                        <p class="text-xs text-zinc-900 font-bold truncate">${item.name}</p>
                        <p class="text-[10px] text-zinc-400">${item.colour} • Size ${item.size} • Qty ${item.quantity || 1}</p>
                      </div>
                    </div>
                    <p class="text-xs font-bold text-zinc-950 font-headline shrink-0">${formatCurrency(item.price * (item.quantity || 1))}</p>
                  </div>
                `;
                })
                .join('')}
            </div>

            <!-- Promo Code / Coupon Box (Item 13) -->
            <div class="pt-3 pb-4 border-t border-zinc-100">
              <label class="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5 font-headline">Promo Code</label>
              <div class="flex gap-2">
                <input 
                  type="text" 
                  id="coupon-code-input" 
                  placeholder="e.g. BEAR10" 
                  class="flex-1 px-3.5 py-2 rounded-lg border border-zinc-200 text-xs font-mono uppercase focus:outline-none focus:border-black tracking-wider transition-colors"
                />
                <button 
                  id="apply-coupon-btn" 
                  type="button" 
                  class="px-4 py-2 rounded-lg bg-black text-white text-xs font-bold uppercase font-headline hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                >
                  Apply
                </button>
              </div>
              <div id="coupon-feedback" class="mt-2 text-[11px] font-semibold hidden"></div>
            </div>

            <!-- Cost Calculations -->
            <div class="flex flex-col gap-2 pt-3 border-t border-zinc-100 text-xs">
              <div class="flex justify-between text-zinc-600">
                <span>Items Subtotal</span>
                <span class="text-zinc-950 font-bold font-headline">${formatCurrency(subtotal)}</span>
              </div>
              
              <div id="discount-row" class="hidden flex justify-between text-emerald-700 font-medium">
                <span id="discount-label">Coupon Discount</span>
                <span id="discount-val" class="font-bold font-headline">-₹0</span>
              </div>

              <div class="flex justify-between text-zinc-600">
                <span>Shipping (DTDC / Standard Courier)</span>
                <span class="text-zinc-700 font-semibold text-[11px]">Pending · Confirmed on WhatsApp</span>
              </div>

              <div class="flex justify-between items-baseline pt-3 mt-1 border-t border-zinc-200">
                <div>
                  <span class="font-headline text-sm uppercase font-bold text-zinc-950">Items Subtotal</span>
                  <p class="text-[10px] text-zinc-400">Shipping charges confirmed on WhatsApp</p>
                </div>
                <span class="font-headline text-xl font-bold text-zinc-950" id="grand-total-display">${formatCurrency(grandTotal)}</span>
              </div>
            </div>

            <!-- Interactive Slide to Confirm Component Container -->
            <div class="mt-6 pt-4 border-t border-zinc-100">
              <p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-headline mb-2 text-center">
                Swipe to Complete Order
              </p>
              
              <!-- Mount root for SlideToConfirm -->
              <div id="slide-to-confirm-mount"></div>

              <!-- Desktop Alternative 1-Click Button -->
              <div class="hidden md:block mt-3">
                <button 
                  id="place-order-whatsapp-btn" 
                  class="w-full py-3.5 px-4 rounded-full bg-black text-white hover:bg-zinc-800 active:scale-[0.99] font-headline text-xs uppercase font-bold tracking-wider shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                  type="button"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.312.045-.698.074-2.127-.517-1.706-.707-2.812-2.454-2.898-2.569-.085-.114-.698-.928-.698-1.77 0-.843.443-1.258.6-1.429.157-.171.343-.214.457-.214.114 0 .228.001.328.006.106.006.248-.04.388.297.144.346.491 1.2.534 1.286.043.086.072.186.014.3-.058.114-.086.186-.171.286-.086.1-.182.223-.26.299-.086.086-.175.18-.075.352.1.171.444.733.953 1.186.655.584 1.207.765 1.378.851.171.086.271.071.371-.043.1-.114.428-.499.542-.671.114-.171.229-.143.386-.086.157.057 1.001.472 1.173.557.171.086.286.129.328.2.043.072.043.415-.101.82z"/>
                  </svg>
                  <span>Or Click to Order via WhatsApp</span>
                </button>
              </div>

              <p class="text-center text-[10px] text-zinc-400 mt-3 leading-relaxed">
                We ship through standard courier partners such as DTDC. We’ll confirm delivery availability, shipping charges, and estimated timing for your PIN code on WhatsApp.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;

  // Coupon Application Logic (Item 13)
  const couponInput = page.querySelector('#coupon-code-input');
  const applyCouponBtn = page.querySelector('#apply-coupon-btn');
  const couponFeedback = page.querySelector('#coupon-feedback');
  const discountRow = page.querySelector('#discount-row');
  const discountLabel = page.querySelector('#discount-label');
  const discountVal = page.querySelector('#discount-val');
  const grandTotalDisplay = page.querySelector('#grand-total-display');

  async function applyCoupon(code) {
    const cleanCode = (code || '').toUpperCase().trim();
    if (!cleanCode) {
      couponFeedback.className = 'mt-2 text-[11px] font-semibold text-red-600 block';
      couponFeedback.textContent = '✕ Please enter a promo code.';
      return;
    }

    try {
      const res = await fetch(`${API_V1}/orders/validate-coupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanCode, cartTotal: subtotal }),
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.data?.valid) {
        couponFeedback.className = 'mt-2 text-[11px] font-semibold text-red-600 block';
        couponFeedback.textContent = `✕ ${json.error?.message || json.message || 'Invalid promo code.'}`;
        return;
      }

      const data = json.data;
      activeCoupon = {
        code: cleanCode,
        type: data.type === 'percentage' ? 'pct' : 'flat',
        value: data.value,
        label: data.label,
      };
      discountAmount = data.discountAmount;
      grandTotal = Math.max(0, subtotal - discountAmount);

      couponFeedback.className = 'mt-2 text-[11px] font-semibold text-emerald-700 flex items-center justify-between';
      couponFeedback.innerHTML = `
        <span>✓ Applied ${cleanCode}: ${data.label}</span>
        <button id="remove-coupon-btn" class="text-zinc-400 hover:text-black font-bold uppercase underline cursor-pointer ml-2">Remove</button>
      `;

      discountLabel.textContent = `Coupon (${cleanCode})`;
      discountVal.textContent = `-${formatCurrency(discountAmount)}`;
      discountRow.classList.remove('hidden');
      discountRow.classList.add('flex');
      grandTotalDisplay.textContent = formatCurrency(grandTotal);

      couponFeedback.querySelector('#remove-coupon-btn')?.addEventListener('click', () => {
        activeCoupon = null;
        discountAmount = 0;
        grandTotal = subtotal;
        discountRow.classList.add('hidden');
        discountRow.classList.remove('flex');
        grandTotalDisplay.textContent = formatCurrency(grandTotal);
        couponFeedback.className = 'hidden';
        couponInput.value = '';
        showToast('Coupon removed', 'info');
      });

      showToast(`Coupon ${cleanCode} applied! Saved ${formatCurrency(discountAmount)}`, 'success');
    } catch {
      couponFeedback.className = 'mt-2 text-[11px] font-semibold text-red-600 block';
      couponFeedback.textContent = '✕ Could not validate coupon. Check connection.';
    }
  }

  applyCouponBtn?.addEventListener('click', () => {
    applyCoupon(couponInput?.value);
  });

  // Real-Time Inline Form Validation (Item 20)
  const fullNameInput = page.querySelector('#full-name');
  const emailInput = page.querySelector('#email-address');
  const mobileInput = page.querySelector('#mobile-number');
  const pincodeInput = page.querySelector('#pin-code');
  const pincodeDropdown = page.querySelector('#pincode-suggestions');
  const localityInput = page.querySelector('#locality');
  const localityDropdown = page.querySelector('#locality-suggestions');
  const addressInput = page.querySelector('#address');
  const cityInput = page.querySelector('#city');
  const districtInput = page.querySelector('#district');

  const fullNameErr = page.querySelector('#full-name-error');
  const emailErr = page.querySelector('#email-error');
  const mobileErr = page.querySelector('#mobile-error');
  const pincodeErr = page.querySelector('#pincode-error');
  const addressErr = page.querySelector('#address-error');
  const cityErr = page.querySelector('#city-error');
  const stateErr = page.querySelector('#state-error');

  function validateField(input, errEl, validator, errorMsg) {
    const val = input.value.trim();
    const isValid = validator(val);
    if (!isValid) {
      input.classList.add('border-red-500', 'bg-red-50/20');
      input.classList.remove('border-zinc-200');
      errEl.textContent = errorMsg;
      errEl.classList.remove('hidden');
      return false;
    } else {
      input.classList.remove('border-red-500', 'bg-red-50/20');
      input.classList.add('border-zinc-200');
      errEl.classList.add('hidden');
      return true;
    }
  }

  fullNameInput?.addEventListener('blur', () => {
    validateField(fullNameInput, fullNameErr, (v) => v.length >= 2, 'Please enter your full legal name');
  });

  emailInput?.addEventListener('blur', () => {
    validateField(emailInput, emailErr, (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address');
  });

  mobileInput?.addEventListener('blur', () => {
    validateField(mobileInput, mobileErr, (v) => /^[6-9]\d{9}$/.test(v), 'Please enter a valid 10-digit Indian mobile number');
  });

  pincodeInput?.addEventListener('blur', () => {
    validateField(pincodeInput, pincodeErr, (v) => /^\d{6}$/.test(v), 'Please enter a valid 6-digit Indian PIN code');
  });

  addressInput?.addEventListener('blur', () => {
    validateField(addressInput, addressErr, (v) => v.length >= 5, 'Please enter a complete street address');
  });

  cityInput?.addEventListener('blur', () => {
    validateField(cityInput, cityErr, (v) => v.length >= 2, 'Please enter your city / district');
  });

  // Hydrate Saved Addresses asynchronously without blocking initial form render or overwriting typed fields
  const savedWrapper = page.querySelector('#saved-addresses-wrapper');
  const savedGrid = page.querySelector('#saved-addresses-grid');
  const savedHeading = page.querySelector('#saved-addresses-heading');
  const toggleNewAddrBtn = page.querySelector('#toggle-new-addr-btn');
  const saveAddressChk = page.querySelector('#save-address-chk');
  const stateSelect = page.querySelector('#state');

  const dirtyFields = new Set();
  [fullNameInput, emailInput, mobileInput, pincodeInput, localityInput, addressInput, cityInput, districtInput, stateSelect].forEach((el) => {
    el?.addEventListener('input', () => dirtyFields.add(el.id));
  });

  // Postal PIN & Locality Autocomplete (debounced, AbortController + stale-guard, keyboard + touch accessible)
  function selectPostalRecord(rec) {
    if (!rec) return;
    if (pincodeInput) {
      pincodeInput.value = rec.pincode || '';
      dirtyFields.add('pin-code');
      pincodeInput.classList.remove('border-red-500', 'bg-red-50/20');
      pincodeInput.classList.add('border-zinc-200');
      pincodeErr?.classList.add('hidden');
    }
    if (localityInput && rec.postOffice) {
      localityInput.value = rec.postOffice;
      dirtyFields.add('locality');
    }
    if (districtInput && rec.district) {
      districtInput.value = rec.district;
      dirtyFields.add('district');
    }
    if (cityInput && rec.district && (!dirtyFields.has('city') || !cityInput.value.trim())) {
      cityInput.value = rec.district;
      cityInput.classList.remove('border-red-500', 'bg-red-50/20');
      cityInput.classList.add('border-zinc-200');
      cityErr?.classList.add('hidden');
    }
    if (stateSelect && rec.state) {
      const matchedOpt = Array.from(stateSelect.options).find(
        (opt) => opt.value.toLowerCase() === rec.state.toLowerCase()
      );
      if (matchedOpt) {
        stateSelect.value = matchedOpt.value;
      } else {
        const opt = document.createElement('option');
        opt.value = rec.state;
        opt.textContent = rec.state;
        stateSelect.appendChild(opt);
        stateSelect.value = rec.state;
      }
      dirtyFields.add('state');
      stateSelect.classList.remove('border-red-500', 'bg-red-50/20');
      stateSelect.classList.add('border-zinc-200');
      stateErr?.classList.add('hidden');
    }
    // Note: #address (street/house/landmark) is always preserved; #city is preserved if manually edited
  }

  function attachPostalAutocomplete({ inputEl, dropdownEl, mode }) {
    if (!inputEl || !dropdownEl) return;
    let debounceTimer = null;
    let activeAbort = null;
    let requestSeq = 0;
    let currentItems = [];
    let activeIdx = -1;

    const closeDropdown = () => {
      dropdownEl.classList.add('hidden');
      inputEl.setAttribute('aria-expanded', 'false');
      activeIdx = -1;
    };

    const renderOptions = () => {
      if (currentItems.length === 0) return;
      dropdownEl.innerHTML = currentItems
        .map(
          (item, idx) => `
          <button
            type="button"
            role="option"
            aria-selected="${idx === activeIdx ? 'true' : 'false'}"
            data-idx="${idx}"
            class="postal-opt-btn w-full text-left px-3.5 py-2.5 min-h-[44px] flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer touch-manipulation ${
              idx === activeIdx ? 'bg-zinc-100 text-black' : 'bg-white text-zinc-800 hover:bg-zinc-50'
            }"
          >
            <span class="font-medium truncate">
              <strong class="font-headline text-zinc-950">${item.postOffice}</strong>
              <span class="text-zinc-500"> · ${item.district}, ${item.state}</span>
            </span>
            <span class="font-mono font-bold text-[11px] text-zinc-900 bg-zinc-100 px-2 py-0.5 rounded shrink-0">${item.pincode}</span>
          </button>
        `
        )
        .join('');
      dropdownEl.classList.remove('hidden');
      inputEl.setAttribute('aria-expanded', 'true');

      dropdownEl.querySelectorAll('.postal-opt-btn').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-idx'));
          const chosen = currentItems[idx];
          if (chosen) {
            selectPostalRecord(chosen);
            closeDropdown();
          }
        });
      });
    };

    const runLookup = async (rawQuery, { ignoreFilters = false } = {}) => {
      const q = String(rawQuery || '').trim();
      const minLen = 2;
      if (q.length < minLen) {
        if (activeAbort) activeAbort.abort();
        currentItems = [];
        closeDropdown();
        return;
      }

      if (activeAbort) activeAbort.abort();
      activeAbort = new AbortController();
      const seq = ++requestSeq;

      dropdownEl.innerHTML = `<div class="px-3.5 py-3 text-xs text-zinc-500 flex items-center gap-2"><span class="inline-block w-3 h-3 rounded-full border-2 border-zinc-400 border-t-black animate-spin"></span><span>Searching postal directory...</span></div>`;
      dropdownEl.classList.remove('hidden');
      inputEl.setAttribute('aria-expanded', 'true');

      const useStateFilter = mode === 'locality' && !ignoreFilters ? (stateSelect?.value || '') : '';
      const useDistrictFilter = mode === 'locality' && !ignoreFilters ? (districtInput?.value || '') : '';

      try {
        const data = await lookupPincodes({
          q,
          district: useDistrictFilter,
          state: useStateFilter,
          limit: 12,
          signal: activeAbort.signal,
        });
        if (seq !== requestSeq) return; // Ignore stale response

        currentItems = Array.isArray(data.results) ? data.results : [];
        activeIdx = currentItems.length > 0 ? 0 : -1;

        if (currentItems.length === 0) {
          const hasFilter = Boolean(useStateFilter || useDistrictFilter);
          dropdownEl.innerHTML = `
            <div class="px-3.5 py-3 text-xs text-zinc-600 flex items-center justify-between gap-2">
              <span>No matching PIN or locality found. You can enter fields manually.</span>
              ${hasFilter ? `<button type="button" id="postal-search-all-btn" class="text-[11px] font-bold uppercase font-headline text-black underline shrink-0 cursor-pointer">Search all India</button>` : ''}
            </div>
          `;
          dropdownEl.querySelector('#postal-search-all-btn')?.addEventListener('mousedown', (e) => e.preventDefault());
          dropdownEl.querySelector('#postal-search-all-btn')?.addEventListener('click', () => {
            runLookup(q, { ignoreFilters: true });
          });
          return;
        }

        renderOptions();
      } catch (err) {
        if (err?.name === 'AbortError' || seq !== requestSeq) return;
        currentItems = [];
        dropdownEl.innerHTML = `
          <div class="px-3.5 py-3 text-xs text-red-700 bg-red-50/50 flex items-center justify-between gap-2">
            <span>Postal lookup unavailable. You can still enter address manually.</span>
            <button type="button" class="postal-retry-btn px-2.5 py-1 rounded bg-black text-white text-[10px] font-bold uppercase font-headline shrink-0 cursor-pointer">Retry</button>
          </div>
        `;
        dropdownEl.querySelector('.postal-retry-btn')?.addEventListener('mousedown', (e) => e.preventDefault());
        dropdownEl.querySelector('.postal-retry-btn')?.addEventListener('click', () => runLookup(q, { ignoreFilters }));
      }
    };

    inputEl.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => runLookup(inputEl.value), 220);
    });

    inputEl.addEventListener('keydown', (e) => {
      if (dropdownEl.classList.contains('hidden') || currentItems.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % currentItems.length;
        renderOptions();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
        renderOptions();
      } else if (e.key === 'Enter' && activeIdx >= 0 && currentItems[activeIdx]) {
        e.preventDefault();
        selectPostalRecord(currentItems[activeIdx]);
        closeDropdown();
      } else if (e.key === 'Escape') {
        closeDropdown();
      }
    });

    inputEl.addEventListener('blur', () => {
      setTimeout(closeDropdown, 160);
    });
  }

  attachPostalAutocomplete({ inputEl: pincodeInput, dropdownEl: pincodeDropdown, mode: 'pin' });
  attachPostalAutocomplete({ inputEl: localityInput, dropdownEl: localityDropdown, mode: 'locality' });

  function bindSavedCardClicks() {
    const savedCards = page.querySelectorAll('.saved-addr-card');
    savedCards.forEach((card) => {
      card.addEventListener('click', () => {
        const addrId = card.getAttribute('data-addr-id');
        const selected = savedAddresses.find((a) => a.id === addrId);
        if (!selected) return;

        savedCards.forEach((c) => {
          c.classList.remove('border-black', 'bg-zinc-50', 'ring-1', 'ring-black', 'shadow-2xs');
          c.classList.add('border-zinc-200', 'bg-white');
        });
        card.classList.add('border-black', 'bg-zinc-50', 'ring-1', 'ring-black', 'shadow-2xs');
        card.classList.remove('border-zinc-200', 'bg-white');

        fullNameInput.value = selected.fullName || '';
        mobileInput.value = selected.phone || '';
        pincodeInput.value = selected.pincode || '';
        if (localityInput) localityInput.value = selected.locality || '';
        addressInput.value = selected.line1 + (selected.line2 ? ', ' + selected.line2 : '');
        cityInput.value = selected.city || '';
        if (districtInput) districtInput.value = selected.district || '';
        if (stateSelect && selected.state) {
          stateSelect.value = selected.state;
        }

        if (saveAddressChk) saveAddressChk.checked = false;

        [fullNameErr, mobileErr, pincodeErr, addressErr, cityErr].forEach((el) => el?.classList.add('hidden'));
        [fullNameInput, mobileInput, pincodeInput, addressInput, cityInput].forEach((el) => {
          el?.classList.remove('border-red-500', 'bg-red-50/20');
          el?.classList.add('border-zinc-200');
        });

        showToast(`Using address: ${selected.label || 'Home'} (${selected.fullName})`, 'info');
      });
    });
  }

  getDemoAddresses()
    .then((addrs) => {
      if (!Array.isArray(addrs) || addrs.length === 0) return;
      savedAddresses = addrs;
      const def = addrs.find((a) => a.default) || addrs[0];

      if (savedHeading) savedHeading.textContent = `Use Saved Address (${addrs.length})`;
      toggleNewAddrBtn?.classList.remove('hidden');
      savedWrapper?.classList.remove('hidden');

      if (savedGrid) {
        savedGrid.innerHTML = addrs
          .map((addr) => {
            const isSelected = def && def.id === addr.id;
            return `
              <div 
                class="saved-addr-card border rounded-xl p-3.5 cursor-pointer transition-all text-xs relative ${
                  isSelected ? 'border-black bg-zinc-50 ring-1 ring-black shadow-2xs' : 'border-zinc-200 hover:border-zinc-400 bg-white'
                }"
                data-addr-id="${addr.id}"
              >
                <div class="flex items-center justify-between mb-1.5">
                  <span class="font-bold font-headline uppercase text-[10px] px-2 py-0.5 rounded bg-zinc-200/80 text-zinc-800">
                    ${addr.label || 'Home'}
                  </span>
                  ${addr.default ? '<span class="text-[9px] font-bold uppercase text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">Default</span>' : ''}
                </div>
                <p class="font-bold text-zinc-950 font-headline">${addr.fullName}</p>
                <p class="text-zinc-600 line-clamp-2 mt-0.5 leading-relaxed">${addr.line1}${addr.line2 ? ', ' + addr.line2 : ''}</p>
                <p class="text-zinc-600 mt-0.5">${addr.city}, ${addr.state} — <span class="font-mono font-medium">${addr.pincode}</span></p>
                <p class="text-zinc-500 font-mono text-[11px] mt-1.5 flex items-center gap-1">
                  <span class="material-symbols-outlined text-[13px]">call</span>
                  <span>${addr.phone}</span>
                </p>
              </div>
            `;
          })
          .join('');
        bindSavedCardClicks();
      }

      // Hydrate default address ONLY into empty, untouched fields
      if (def) {
        if (!dirtyFields.has('full-name') && !fullNameInput.value.trim()) fullNameInput.value = def.fullName || '';
        if (!dirtyFields.has('mobile-number') && !mobileInput.value.trim()) mobileInput.value = def.phone || '';
        if (!dirtyFields.has('pin-code') && !pincodeInput.value.trim()) pincodeInput.value = def.pincode || '';
        if (localityInput && !dirtyFields.has('locality') && !localityInput.value.trim()) localityInput.value = def.locality || '';
        if (!dirtyFields.has('address') && !addressInput.value.trim()) addressInput.value = def.line1 + (def.line2 ? ', ' + def.line2 : '');
        if (!dirtyFields.has('city') && !cityInput.value.trim()) cityInput.value = def.city || '';
        if (districtInput && !dirtyFields.has('district') && !districtInput.value.trim()) districtInput.value = def.district || '';
        if (stateSelect && !dirtyFields.has('state') && def.state) stateSelect.value = def.state;
      }
    })
    .catch(() => {});

  toggleNewAddrBtn?.addEventListener('click', () => {
    const savedCards = page.querySelectorAll('.saved-addr-card');
    savedCards.forEach((c) => {
      c.classList.remove('border-black', 'bg-zinc-50', 'ring-1', 'ring-black', 'shadow-2xs');
      c.classList.add('border-zinc-200', 'bg-white');
    });

    // Clear form inputs for entering a brand new address
    fullNameInput.value = '';
    mobileInput.value = '';
    pincodeInput.value = '';
    if (localityInput) localityInput.value = '';
    addressInput.value = '';
    cityInput.value = '';
    if (districtInput) districtInput.value = '';
    if (stateSelect) stateSelect.value = '';
    if (saveAddressChk) saveAddressChk.checked = true;

    [fullNameErr, mobileErr, pincodeErr, addressErr, cityErr].forEach((el) => el?.classList.add('hidden'));
    [fullNameInput, mobileInput, pincodeInput, addressInput, cityInput].forEach((el) => {
      el?.classList.remove('border-red-500', 'bg-red-50/20');
      el?.classList.add('border-zinc-200');
    });

    fullNameInput.focus();
    showToast('Enter new delivery address', 'info');
  });

  function validateAllDeliveryInputs() {
    const isNameValid = validateField(fullNameInput, fullNameErr, (v) => v.length >= 2, 'Please enter your full legal name');
    const isEmailValid = validateField(emailInput, emailErr, (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address');
    const isMobileValid = validateField(mobileInput, mobileErr, (v) => /^[6-9]\d{9}$/.test(v), 'Please enter a valid 10-digit Indian mobile number');
    const isPinValid = validateField(pincodeInput, pincodeErr, (v) => /^\d{6}$/.test(v), 'Please enter a valid 6-digit Indian PIN code');
    const isAddrValid = validateField(addressInput, addressErr, (v) => v.length >= 5, 'Please enter a complete street address');
    const isCityValid = validateField(cityInput, cityErr, (v) => v.length >= 2, 'Please enter your city / town');
    const isStateValid = stateSelect ? validateField(stateSelect, stateErr, (v) => v.length >= 2, 'Please select your state') : true;

    if (!isNameValid) fullNameInput.focus();
    else if (!isEmailValid) emailInput.focus();
    else if (!isMobileValid) mobileInput.focus();
    else if (!isPinValid) pincodeInput.focus();
    else if (!isAddrValid) addressInput.focus();
    else if (!isCityValid) cityInput.focus();
    else if (!isStateValid) stateSelect?.focus();

    if (!(isNameValid && isEmailValid && isMobileValid && isPinValid && isAddrValid && isCityValid && isStateValid)) {
      showToast('Please fix the highlighted fields before placing your order', 'error');
      return false;
    }
    return true;
  }

  // Unified Order Execution logic with WhatsApp Verification
  async function executeOrderPlacement() {
    try {
      const fullName = fullNameInput.value.trim();
      const email = emailInput.value.trim();
      const mobile = mobileInput.value.trim();
      const pincode = pincodeInput.value.trim();
      const locality = localityInput?.value.trim() || '';
      const address = addressInput.value.trim();
      const city = cityInput.value.trim();
      const district = districtInput?.value.trim() || '';
      const state = page.querySelector('#state').value.trim();

      const order = await submitOrder(cart, {
        fullName,
        email,
        mobile,
        pincode,
        locality,
        address,
        city,
        district,
        state,
        coupon: activeCoupon ? activeCoupon.code : null,
        discount: discountAmount,
        grandTotal,
      });

      if (!order) return false;

      // Save address to user's address book if requested
      if (saveAddressChk?.checked) {
        const isAlreadySaved = savedAddresses.some(
          (a) => a.phone === mobile && a.pincode === pincode && a.line1.toLowerCase().trim() === address.toLowerCase().trim()
        );
        if (!isAlreadySaved) {
          addAddress({
            label: 'Home',
            fullName,
            phone: mobile,
            line1: address,
            line2: [locality, district].filter(Boolean).join(', '),
            locality,
            district,
            city,
            state,
            pincode,
            default: savedAddresses.length === 0,
          });
        }
      }

    const serverTotal = typeof order.total === 'number' ? order.total : grandTotal;
    const serverDiscount = typeof order.discount === 'number' ? order.discount : discountAmount;

    // Prefer server-returned WhatsApp handoff URL and authoritative total
    let waUrl = order.whatsappHandoff?.whatsappUrl;
    if (!waUrl) {
      const waText = generateWhatsAppMessage({
        ...order,
        total: serverTotal,
        coupon: activeCoupon ? activeCoupon.code : null,
        discount: serverDiscount,
      });
      waUrl = `https://wa.me/919605210198?text=${encodeURIComponent(waText)}`;
    }

    // Persist pending order in sessionStorage and clear cart so returning/refreshing cannot create duplicates
    const pendingSnapshot = {
      order,
      waUrl,
      serverTotal,
      serverDiscount,
      fullName,
      mobile,
      address,
      city,
      state,
      pincode,
      couponCode: activeCoupon ? activeCoupon.code : null,
      cartSnapshot: cart,
    };
    try { sessionStorage.setItem('bear_pending_checkout_order', JSON.stringify(pendingSnapshot)); } catch {}
    setState({ cart: [] });

    // Open WhatsApp with popup-blocker fallback
    const waPopup = window.open(waUrl, '_blank', 'noopener,noreferrer');
    if (!waPopup || waPopup.closed || typeof waPopup.closed === 'undefined') {
      showToast(`Popup blocked — use the "Open WhatsApp" button below for #${order.orderNumber}.`, 'info');
    } else {
      showToast(`WhatsApp opened for #${order.orderNumber}. Please send message!`, 'info');
    }

    // Stage 1: Verification Pending Screen (Server status is Reserved / pending_whatsapp)
    const isPreorderOrder = Boolean(order.isPreorder || order.orderType === 'preorder');
    function renderVerificationPendingScreen() {
      container.innerHTML = `
        <div class="max-w-[720px] mx-auto px-4 sm:px-6 md:px-gutter-desktop py-12 md:py-16 text-center">
          <!-- Pending Status Indicator -->
          <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold uppercase tracking-wider mb-4 shadow-2xs">
            <span class="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
            <span>Order request received · Awaiting store confirmation.</span>
          </div>

          <h1 class="font-headline text-2xl md:text-3xl font-extrabold uppercase text-zinc-950 mb-2">
            ${isPreorderOrder ? `Preorder Request: ${order.orderNumber}` : `Order Reserved: ${order.orderNumber}`}
          </h1>
          <p class="text-xs sm:text-sm text-zinc-600 mb-6 leading-relaxed max-w-lg mx-auto">
            ${isPreorderOrder
              ? 'Your preorder request has been recorded. Send the pre-filled WhatsApp message to our store team — <strong>dispatch timing will be confirmed on WhatsApp</strong>.'
              : 'Your stock is reserved. Send the pre-filled WhatsApp message to our store team — <strong>your status will update to Confirmed once the store verifies your message</strong>.'}
          </p>

          <!-- Order Summary Card -->
          <div class="p-5 sm:p-6 rounded-xl bg-zinc-50 text-left mb-6 border border-zinc-200 shadow-2xs">
            <div class="flex items-center justify-between pb-3 border-b border-zinc-200">
              <span class="font-headline text-xs uppercase text-zinc-950 font-bold">Reservation Summary</span>
              <span class="text-[11px] font-bold uppercase px-2 py-0.5 bg-amber-100 text-amber-900 rounded-sm">
                Reserved (Pending Confirmation)
              </span>
            </div>
            
            <div class="py-3 border-b border-zinc-100 space-y-1.5">
              ${(order.items || []).map(item => `
                <div class="flex items-center justify-between text-xs text-zinc-800">
                  <span class="font-medium">${item.name} (${item.size} / ${item.colour}) × ${item.quantity || 1}</span>
                  <span class="font-bold text-zinc-950">₹${((item.price || 0) * (item.quantity || 1)).toLocaleString('en-IN')}</span>
                </div>
              `).join('')}
            </div>

            <div class="pt-3 text-xs text-zinc-700 space-y-1">
              <p><strong>Deliver To:</strong> ${fullName} (${mobile})</p>
              <p><strong>Address:</strong> ${address}, ${city}, ${state} — ${pincode}</p>
              ${activeCoupon ? `<p class="text-emerald-700 font-semibold"><strong>Coupon:</strong> ${activeCoupon.code} (-${formatCurrency(serverDiscount)})</p>` : ''}
              <p class="text-sm font-bold text-zinc-950 pt-1">
                <strong>Total Due:</strong> ${formatCurrency(serverTotal)}
              </p>
            </div>
          </div>

          <!-- Explicit Verification Actions -->
          <div class="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button id="btn-confirm-sent" class="w-full sm:w-auto px-6 py-3.5 rounded-full ${mode === 'sow' ? 'bg-[#80534C]' : 'bg-black'} hover:opacity-90 active:scale-95 text-white text-xs font-bold uppercase font-headline shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all">
              <svg class="w-4 h-4 stroke-[2.5]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round"></path>
              </svg>
              <span>I Sent the Message — View Order Receipt</span>
            </button>

            <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="w-full sm:w-auto px-5 py-3.5 rounded-full bg-[#25D366] hover:bg-[#20ba59] active:scale-95 text-white text-xs font-bold uppercase font-headline flex items-center justify-center gap-2 shadow-xs no-underline transition-all">
              <svg class="w-4 h-4 fill-white" viewBox="0 0 24 24">
                <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981z"/>
              </svg>
              <span>Open WhatsApp</span>
            </a>

            <button id="btn-cancel-return-cart" class="w-full sm:w-auto px-5 py-3.5 rounded-full border border-zinc-300 text-zinc-700 hover:text-black hover:bg-zinc-100 active:scale-95 text-xs font-bold uppercase font-headline flex items-center justify-center gap-1.5 cursor-pointer transition-all">
              <span>✕ Cancel &amp; Return to Bag</span>
            </button>
          </div>

          <p class="text-[11px] text-zinc-400 mt-4">
            If WhatsApp didn't open automatically, click <strong>Open WhatsApp</strong> above.
          </p>
        </div>
      `;

      // Button: Customer Sent Message -> Save durable receipt & open receipt page (status stays Reserved until server confirms)
      container.querySelector('#btn-confirm-sent')?.addEventListener('click', () => {
        confirmOrder(order.orderNumber);
        setState({ cart: [] });
        showToast('Reservation recorded! Awaiting store confirmation.', 'info');
        const receiptData = {
          id: order.orderNumber,
          orderNumber: order.orderNumber,
          backendId: order.backendId || null,
          isPreorder: isPreorderOrder,
          orderType: order.orderType || (isPreorderOrder ? 'preorder' : 'regular'),
          status: order.status || 'pending_whatsapp',
          date: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }),
          items: (order.items || []).map(i => ({ name: i.name, size: i.size, colour: i.colour, qty: i.quantity || 1, price: i.price })),
          address: { name: fullName, line: address, city, state, pin: pincode, mobile },
          payment: 'WhatsApp-Assisted Order (No Online Payment Gateway)',
          shipping: 'Pending · Confirmed on WhatsApp',
          eta: order.estimatedDelivery || (isPreorderOrder ? 'Dispatch timing will be confirmed on WhatsApp.' : 'Confirmed on WhatsApp'),
          coupon: activeCoupon ? activeCoupon.code : null,
          discount: serverDiscount,
          grandTotal: serverTotal,
          whatsappUrl: waUrl,
        };
        try {
          sessionStorage.removeItem('bear_pending_checkout_order');
          sessionStorage.setItem(`bear_order_receipt_${order.orderNumber}`, JSON.stringify(receiptData));
          sessionStorage.setItem('bear_last_order_ref', order.orderNumber);
        } catch { /* ignore quota */ }
        window.location.hash = `#order-confirmation?ref=${encodeURIComponent(order.orderNumber)}`;
      });

      // Button: Cancel Reservation -> Await server cancellation (signed-in) or verified guest request
      const cancelBtn = container.querySelector('#btn-cancel-return-cart');
      cancelBtn?.addEventListener('click', async () => {
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Cancelling...';
        try {
          const hasToken = !!get('bear_auth_session')?.access_token;
          if (hasToken && order.backendId) {
            await cancelOrder(order.backendId, 'Customer cancelled before WhatsApp verification');
            showToast('Order cancelled and stock released.', 'info');
          } else {
            await requestCancellation(order.orderNumber, 'Customer cancelled before WhatsApp verification', '', order.guestActionToken || '');
            showToast('Cancellation request recorded for this reservation.', 'info');
          }
          try { sessionStorage.removeItem('bear_pending_checkout_order'); } catch {}
          setState({ cart });
          window.location.hash = '#cart';
        } catch (err) {
          showToast(err.message || 'Could not cancel order. Please try again.', 'error');
          cancelBtn.disabled = false;
          cancelBtn.innerHTML = '<span>✕ Cancel &amp; Return to Bag</span>';
        }
      });
    }

    // Stage 2: Final Confirmed View
    function renderOrderConfirmedScreen() {
      try {
        triggerOrderConfetti();
      } catch {}
      container.innerHTML = `
        <div class="max-w-[720px] mx-auto px-4 sm:px-6 md:px-gutter-desktop py-16 md:py-20 text-center">
          <div class="w-16 h-16 rounded-full bg-green-100 text-green-700 flex items-center justify-center mx-auto mb-4">
            <span class="material-symbols-outlined text-3xl">check_circle</span>
          </div>
          <h1 class="font-headline text-2xl md:text-3xl font-extrabold uppercase text-zinc-950 mb-2">Order Confirmed & Verified</h1>
          <p class="text-sm font-bold text-green-700 uppercase font-headline mb-4">Order ID: ${order.orderNumber}</p>
          <p class="text-xs sm:text-sm text-zinc-600 mb-6 leading-relaxed max-w-lg mx-auto">
            Your WhatsApp message has been recorded. Our fulfilment desk has assigned your dispatch queue. You will receive live courier tracking alerts directly on WhatsApp.
          </p>

          <div class="p-5 sm:p-6 rounded-xl bg-zinc-50 text-left mb-6 border border-zinc-200">
            <p class="font-headline text-xs uppercase text-zinc-950 font-bold mb-3 pb-1 border-b border-zinc-200">Shipment Details</p>
            <p class="text-xs text-zinc-700"><strong>Recipient:</strong> ${fullName} (${mobile})</p>
            <p class="text-xs text-zinc-700 mt-1"><strong>Address:</strong> ${address}, ${city}, ${state} — ${pincode}</p>
            ${activeCoupon ? `<p class="text-xs text-emerald-700 mt-1 font-semibold"><strong>Coupon Applied:</strong> ${activeCoupon.code} (-${formatCurrency(discountAmount)})</p>` : ''}
            <p class="text-xs text-zinc-700 mt-1"><strong>Items Subtotal:</strong> ${formatCurrency(grandTotal)} (Shipping pending confirmation)</p>
            <p class="text-xs text-amber-700 mt-1 font-bold"><strong>Status:</strong> Awaiting Store Confirmation on WhatsApp</p>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-3">
            <a href="#" class="px-6 py-3 rounded-full ${mode === 'sow' ? 'bg-[#80534C]' : 'bg-black'} text-white text-xs font-bold uppercase font-headline no-underline shadow-xs">
              Return to Store
            </a>
            <a href="#track-order" class="px-6 py-3 rounded-full border border-zinc-200 text-zinc-800 hover:bg-zinc-100 text-xs font-bold uppercase font-headline no-underline">
              Track Shipment
            </a>
          </div>
        </div>
      `;
    }

    renderVerificationPendingScreen();
    return true;
  } catch (err) {
    showToast(err.message || 'Order failed. Please check connection.', 'error');
    return false;
  }
}

  // Mount Slide to Confirm
  const slideMount = page.querySelector('#slide-to-confirm-mount');
  if (slideMount) {
    const slider = createSlideToConfirm({
      confirmedLabel: 'ORDER RESERVED',
      validate: () => validateAllDeliveryInputs(),
      onConfirm: async () => await executeOrderPlacement(),
    });
    slideMount.appendChild(slider);
  }

  // 1-Click WhatsApp CTA fallback button
  page.querySelector('#place-order-whatsapp-btn')?.addEventListener('click', async () => {
    if (!validateAllDeliveryInputs()) return;
    try {
      triggerOrderConfetti();
    } catch {}
    await executeOrderPlacement();
  });

  container.innerHTML = '';
  container.appendChild(page);
}

export default { render };
