import { isInWishlist, toggleWishlist } from '../state/store.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { showToast } from './toast.js';
import { addItem } from '../services/cartService.js';
import { getProductBySlug } from '../services/productService.js';
import { animateHeart, cartAddFeedback, flyToCart } from '../utils/animations.js';
import { buildResponsiveImageAttrs } from '../utils/imageUrl.js';

/**
 * Fallback SVG placeholder
 */
function makePlaceholderSVG(name, mode = 'bear') {
  const bgColor = mode === 'sow' ? '#EFE7DF' : '#F4F4F5';
  const textColor = mode === 'sow' ? '#8A625B' : '#71717A';
  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return `
    <svg viewBox="0 0 300 400" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <rect width="300" height="400" fill="${bgColor}"/>
      <text x="150" y="185" font-family="'Space Grotesk', system-ui" font-size="44" font-weight="700" fill="${textColor}" text-anchor="middle" dominant-baseline="middle" opacity="0.4">${initials}</text>
      <text x="150" y="240" font-family="'Plus Jakarta Sans', system-ui" font-size="12" font-weight="600" fill="${textColor}" text-anchor="middle" opacity="0.4">${name}</text>
    </svg>
  `;
}

/**
 * Global Quick-Add Bottom Sheet / Modal
 * Opens a responsive slide-up sheet anchored to the screen — NEVER overflows inside the card
 */
export async function openQuickAddSheet(initialProduct) {
  const existingSheet = document.getElementById('quick-add-sheet-root');
  if (existingSheet) existingSheet.remove();

  let product = initialProduct;
  if (initialProduct?.slug || initialProduct?.id) {
    try {
      const fresh = await getProductBySlug(initialProduct.slug || initialProduct.id, { forceRefresh: true });
      if (fresh) product = fresh;
    } catch { /* fall back to card product */ }
  }

  const root = document.createElement('div');
  root.id = 'quick-add-sheet-root';
  root.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs transition-opacity duration-200';

  // Trust server effectiveStatus; fall back to individual flags only if status absent
  const _serverStatus = product.effectiveStatus || null;
  const isComingSoon = _serverStatus ? _serverStatus === 'coming_soon' : Boolean(product.isComingSoon || product.sellingMode === 'coming_soon');
  const isStockout = _serverStatus ? _serverStatus === 'stockout' : Boolean(product.isStockout || product.sellingMode === 'stockout');
  const isPreorder = _serverStatus ? _serverStatus === 'preorder' : Boolean(product.isPreorder || product.sellingMode === 'preorder');
  if (isComingSoon || isStockout) {
    showToast(isComingSoon ? `"${product.name}" is Coming Soon.` : `"${product.name}" is currently out of stock.`, 'info');
    return;
  }

  let selectedColour = product.colours[0]?.name || 'Standard';

  // Compute exact (colour, size) availability from variants when present
  const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  function getSizesForColour(colourName) {
    const sizeMap = new Map();
    const variantsList = Array.isArray(product.variants) ? product.variants : [];
    const colourVariants = variantsList.filter(
      (v) => !v.colour || v.colour.toLowerCase() === String(colourName || '').toLowerCase()
    );
    const source = colourVariants.length > 0 ? colourVariants : (product.sizes || []);
    source.forEach((s) => {
      const sizeName = typeof s === 'string' ? s : s?.size;
      if (!sizeName) return;
      const isAvail = s.available !== undefined ? Boolean(s.available) : true;
      if (!sizeMap.has(sizeName)) {
        sizeMap.set(sizeName, { size: sizeName, available: isAvail });
      } else if (isAvail) {
        sizeMap.get(sizeName).available = true;
      }
    });
    return sizeMap.size > 0
      ? Array.from(sizeMap.values()).sort((a, b) => {
          const idxA = SIZE_ORDER.indexOf(a.size);
          const idxB = SIZE_ORDER.indexOf(b.size);
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          if (idxA !== -1) return -1;
          if (idxB !== -1) return 1;
          return a.size.localeCompare(b.size);
        })
      : product.sizes || [];
  }

  let displaySizes = getSizesForColour(selectedColour);
  let selectedSize = displaySizes.find((s) => s.available)?.size || displaySizes[0]?.size || 'M';
  const hasRealImage = product.images && product.images[0] && (product.images[0].startsWith('http') || product.images[0].startsWith('/'));
  const firstImage = hasRealImage ? product.images[0] : null;
  const imgAttrs = firstImage
    ? buildResponsiveImageAttrs(firstImage, {
        widths: [240, 400, 640],
        sizes: '(max-width: 640px) 46vw, (max-width: 1024px) 31vw, 320px',
        defaultWidth: 400,
      })
    : null;
  const isSow = product.mode === 'sow';

  root.innerHTML = `
    <div class="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto border border-zinc-100 sheet-slide-up" style="will-change:transform" role="dialog" aria-modal="true" aria-labelledby="qa-sheet-title">
      <!-- Header: Thumb, Details & Close -->
      <div class="flex items-start justify-between pb-3 border-b border-zinc-100">
        <div class="flex items-center gap-3">
          <div class="w-14 h-16 rounded-lg overflow-hidden bg-zinc-100 shrink-0">
            ${
              firstImage
                ? `<img src="${firstImage}" alt="${product.name}" class="w-full h-full object-cover" />`
                : makePlaceholderSVG(product.name, product.mode)
            }
          </div>
          <div>
            <p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-headline">${product.mode.toUpperCase()}</p>
            <h3 id="qa-sheet-title" class="text-sm font-bold text-zinc-900 font-headline line-clamp-1">${product.name}</h3>
            <div class="flex items-baseline gap-1.5 mt-0.5">
              <span class="text-sm font-bold text-zinc-950 font-headline">₹${product.price.toLocaleString('en-IN')}</span>
              ${product.compareAtPrice ? `<span class="text-xs text-zinc-400 line-through">₹${product.compareAtPrice.toLocaleString('en-IN')}</span>` : ''}
            </div>
          </div>
        </div>
        <button id="qa-close-btn" class="w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 flex items-center justify-center text-zinc-500 hover:text-black transition-colors cursor-pointer" aria-label="Close">
          ✕
        </button>
      </div>

      <!-- Colour Selection -->
      ${
        product.colours.length > 1
          ? `
        <div>
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-bold uppercase tracking-wider text-zinc-700 font-headline">Colour: <span id="qa-colour-name" class="font-normal text-zinc-500">${selectedColour}</span></span>
          </div>
          <div class="flex items-center gap-2">
            ${product.colours
              .map(
                (c, idx) => `
              <button class="qa-colour-btn w-7 h-7 rounded-full border-2 transition-all cursor-pointer ${
                idx === 0 ? (isSow ? 'border-[#80534C] ring-2 ring-offset-2 ring-[#80534C]' : 'border-black ring-2 ring-offset-2 ring-black') : 'border-zinc-200 hover:border-zinc-400'
              }" style="background-color:${c.hex}" data-colour="${c.name}" title="${c.name}" aria-label="Select ${c.name} colour"></button>
            `
              )
              .join('')}
          </div>
        </div>
      `
          : ''
      }

      <!-- Size Selection (Touch-friendly 44px pills) -->
      <div>
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-bold uppercase tracking-wider text-zinc-700 font-headline">Select Size</span>
          <span class="text-[11px] text-zinc-400">Regular fit</span>
        </div>
        <div class="grid grid-cols-5 gap-2">
          ${displaySizes
            .map(
              (s) => `
            <button class="qa-size-btn h-11 rounded-lg border font-headline text-xs font-bold transition-all cursor-pointer ${
              s.size === selectedSize
                ? isSow
                  ? 'border-[#80534C] bg-[#80534C] text-white shadow-sm'
                  : 'border-black bg-black text-white shadow-sm'
                : s.available
                ? 'border-zinc-200 bg-white text-zinc-800 hover:border-black'
                : 'border-zinc-100 bg-zinc-50 text-zinc-300 cursor-not-allowed line-through'
            }" data-size="${s.size}" ${!s.available ? 'disabled' : ''}>
              ${s.size}
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      <!-- Add to Bag CTA Button -->
      <button id="qa-submit-btn" class="w-full py-3.5 rounded-full ${
        isSow ? 'bg-[#80534C]' : 'bg-black'
      } text-white font-headline text-xs uppercase font-bold tracking-wider hover:opacity-90 active:scale-[0.99] transition-all shadow-md mt-1 cursor-pointer">
        ${isPreorder ? 'Request Preorder' : 'Add to Bag'} • ₹${product.price.toLocaleString('en-IN')}
      </button>
    </div>
  `;

  document.body.appendChild(root);

  // Close Sheet Function with Escape key cleanup
  const handleKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', handleKeyDown);

  const close = () => {
    window.removeEventListener('keydown', handleKeyDown);
    root.remove();
  };

  root.querySelector('#qa-close-btn')?.addEventListener('click', close);
  root.addEventListener('click', (e) => {
    if (e.target === root) close();
  });

  // Colour Selection Handler — updates per-colour size availability
  function refreshQuickAddSizes() {
    displaySizes = getSizesForColour(selectedColour);
    if (!displaySizes.some((s) => s.size === selectedSize && s.available)) {
      selectedSize = displaySizes.find((s) => s.available)?.size || displaySizes[0]?.size || 'M';
    }
    root.querySelectorAll('.qa-size-btn').forEach((btn) => {
      const match = displaySizes.find((s) => s.size === btn.dataset.size);
      const isAvail = match ? Boolean(match.available) : false;
      btn.disabled = !isAvail;
      btn.className = `qa-size-btn h-11 rounded-lg border font-headline text-xs font-bold transition-all ${
        !isAvail
          ? 'border-zinc-100 bg-zinc-50 text-zinc-300 cursor-not-allowed line-through'
          : btn.dataset.size === selectedSize
          ? isSow
            ? 'border-[#80534C] bg-[#80534C] text-white shadow-sm cursor-pointer'
            : 'border-black bg-black text-white shadow-sm cursor-pointer'
          : 'border-zinc-200 bg-white text-zinc-800 hover:border-black cursor-pointer'
      }`;
    });
    const submitBtn = root.querySelector('#qa-submit-btn');
    const hasAnyAvail = displaySizes.some((s) => s.available);
    if (submitBtn) {
      submitBtn.disabled = !hasAnyAvail;
      submitBtn.classList.toggle('opacity-50', !hasAnyAvail);
      submitBtn.classList.toggle('cursor-not-allowed', !hasAnyAvail);
    }
  }

  root.querySelectorAll('.qa-colour-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedColour = btn.dataset.colour;
      const label = root.querySelector('#qa-colour-name');
      if (label) label.textContent = selectedColour;

      btn.classList.remove('swatch-pop');
      void btn.offsetWidth;
      btn.classList.add('swatch-pop');
      btn.addEventListener('animationend', () => btn.classList.remove('swatch-pop'), { once: true });

      root.querySelectorAll('.qa-colour-btn').forEach((b) => {
        b.className = `qa-colour-btn w-7 h-7 rounded-full border-2 transition-all cursor-pointer ${
          b.dataset.colour === selectedColour
            ? isSow
              ? 'border-[#80534C] ring-2 ring-offset-2 ring-[#80534C]'
              : 'border-black ring-2 ring-offset-2 ring-black'
            : 'border-zinc-200 hover:border-zinc-400'
        }`;
      });
      refreshQuickAddSizes();
    });
  });

  // Size Selection Handler
  root.querySelectorAll('.qa-size-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      selectedSize = btn.dataset.size;
      root.querySelectorAll('.qa-size-btn:not([disabled])').forEach((b) => {
        const isMatch = b.dataset.size === selectedSize;
        b.className = `qa-size-btn h-11 rounded-lg border font-headline text-xs font-bold transition-all cursor-pointer ${
          isMatch
            ? isSow
              ? 'border-[#80534C] bg-[#80534C] text-white shadow-sm size-pill-elastic'
              : 'border-black bg-black text-white shadow-sm size-pill-elastic'
            : 'border-zinc-200 bg-white text-zinc-800 hover:border-black'
        }`;
      });
    });
  });

  // Submit Handler — capture rect BEFORE closing the sheet
  root.querySelector('#qa-submit-btn')?.addEventListener('click', (e) => {
    addItem({
      id: product.id,
      slug: product.slug || product.id,
      name: product.name,
      price: product.price,
      size: selectedSize,
      colour: selectedColour,
      image: firstImage,
      mode: product.mode,
      isPreorder,
    });
    // flyToCart must read getBoundingClientRect() while the button is still in DOM
    flyToCart(e.currentTarget, firstImage);
    showToast(`Added ${product.name} (${selectedSize}) to Bag!`, 'success');
    // Delay close by one rAF tick so the particle start position is captured first
    requestAnimationFrame(() => close());
  });
}

/**
 * Create a full Flipkart-style e-commerce product card DOM element
 * Self-contained, balanced, and never overflows
 */
export function createProductCard(product) {
  const card = document.createElement('article');
  card.className = 'group flex flex-col cursor-pointer bg-white border border-zinc-200/80 p-2 sm:p-2.5 product-card-3d';
  card.setAttribute('data-purpose', 'product-card');
  card.setAttribute('data-product-id', product.id);

  const wishlisted = isInWishlist(product.id);
  const displayColours = (product.colours || []).slice(0, 3);
  const extraColours = (product.colours || []).length - 3;
  let selectedColour = displayColours[0]?.name || 'Standard';

  // Trust server-supplied effectiveStatus first; only fall back to variant scan if the server
  // did not supply it (legacy/cached products without the new fields).
  const serverStatus = product.effectiveStatus || null;
  const isComingSoon = serverStatus
    ? serverStatus === 'coming_soon'
    : Boolean(product.isComingSoon || product.sellingMode === 'coming_soon');
  const isPreorder = serverStatus
    ? serverStatus === 'preorder'
    : Boolean(product.isPreorder || product.sellingMode === 'preorder');
  const isStockout = serverStatus
    ? serverStatus === 'stockout'
    : Boolean(
        product.isStockout ||
          product.sellingMode === 'stockout' ||
          (!isComingSoon &&
            !isPreorder &&
            Array.isArray(product.variants) &&
            product.variants.length > 0 &&
            product.variants.every((v) => !v.available))
      );
  const canOrder = !isComingSoon && !isStockout;

  function resolveCardImageForColour(colourName) {
    const byColour =
      product.primaryImageByColour?.[colourName] ||
      product.imagesByColour?.[colourName]?.[0];
    if (byColour && (byColour.startsWith('http') || byColour.startsWith('/'))) return byColour;
    if (product.images && product.images[0] && (product.images[0].startsWith('http') || product.images[0].startsWith('/'))) {
      return product.images[0];
    }
    return null;
  }

  const firstImage = resolveCardImageForColour(selectedColour);
  const imgAttrs = firstImage
    ? buildResponsiveImageAttrs(firstImage, {
        widths: [240, 400, 640],
        sizes: '(max-width: 640px) 46vw, (max-width: 1024px) 31vw, 320px',
        defaultWidth: 400,
      })
    : null;
  const productHref = `#product/${product.slug}${selectedColour && selectedColour !== 'Standard' ? `?colour=${encodeURIComponent(selectedColour)}` : ''}`;

  const discountPercent = product.compareAtPrice && product.compareAtPrice > product.price 
    ? Math.round(((product.compareAtPrice - product.price) / product.compareAtPrice) * 100) 
    : null;

  const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
  const isRecentCreation = (product.createdAt || product.created_at) 
    ? ((Date.now() - new Date(product.createdAt || product.created_at).getTime()) <= FOURTEEN_DAYS_MS && 
       (Date.now() - new Date(product.createdAt || product.created_at).getTime()) >= 0)
    : false;
  const isNewArrival = Boolean(product.new || isRecentCreation);

  card.innerHTML = `
    <!-- Dynamic Light Sheen Overlay -->
    <div class="card-sheen"></div>

    <!-- Thumbnail Container with 3:4 aspect ratio -->
    <div class="relative bg-zinc-100 overflow-hidden aspect-[3/4] mb-2 flex-shrink-0">
      <a href="${productHref}" class="card-product-link block w-full h-full no-underline hover:no-underline" aria-label="View ${product.name}">
        ${
          firstImage && imgAttrs
            ? `<img src="${imgAttrs.src}" ${imgAttrs.srcset ? `srcset="${imgAttrs.srcset}" sizes="${imgAttrs.sizes}"` : ''} alt="${product.name}" width="400" height="533" class="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300" loading="lazy" decoding="async" onerror="if(this.src!=='${imgAttrs.fallbackSrc}'){this.removeAttribute('srcset');this.src='${imgAttrs.fallbackSrc}';}" data-fallback-name="${product.name}" data-fallback-mode="${product.mode}" />`
            : makePlaceholderSVG(product.name, product.mode)
        }
      </a>

      <!-- Badges: Top Left (aligned with BEAR monochrome & SOW terracotta/cream UI) -->
      <div class="absolute top-2 left-2 flex flex-col gap-1 z-10 pointer-events-none">
        ${isComingSoon || isPreorder || isStockout ? `
          <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full backdrop-blur-md font-headline text-[8.5px] uppercase font-bold tracking-wider shadow-xs border ${
            isStockout
              ? 'bg-zinc-200/95 text-zinc-700 border-zinc-300'
              : product.mode === 'sow'
              ? 'bg-[#332923]/90 text-[#FAF7F5] border-[#E8DDD3]/25'
              : 'bg-zinc-950/90 text-white border-white/15'
          }">
            <span>${isComingSoon ? 'Coming Soon' : isPreorder ? 'Preorder' : 'Out of stock'}</span>
          </span>
        ` : ''}
        ${!isComingSoon && !isPreorder && !isStockout && isNewArrival ? `
          <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full backdrop-blur-md font-headline text-[8.5px] uppercase font-bold tracking-wider shadow-xs border ${
            product.mode === 'sow'
              ? 'bg-[#FAF7F5]/95 text-[#332923] border-[#E8DDD3]'
              : 'bg-white/95 text-zinc-950 border-zinc-200/80'
          }">
            <span class="w-1.5 h-1.5 rounded-full ${product.mode === 'sow' ? 'bg-[#80534C]' : 'bg-zinc-950'}"></span>
            <span>NEW ARRIVAL</span>
          </span>
        ` : ''}
        ${product.bestseller ? `
          <span class="inline-flex items-center px-2 py-0.5 rounded-full backdrop-blur-md font-headline text-[8.5px] uppercase font-bold tracking-wider shadow-xs border ${
            product.mode === 'sow'
              ? 'bg-[#80534C]/95 text-white border-white/20'
              : 'bg-zinc-950/90 text-white border-white/15'
          }">Top Seller</span>
        ` : ''}
        ${product.bestseller ? `
          <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full backdrop-blur-md font-headline text-[8.5px] uppercase font-bold tracking-wider shadow-xs border ${
            product.mode === 'sow'
              ? 'bg-[#332923]/90 text-[#FAF7F5] border-[#E8DDD3]/25'
              : 'bg-zinc-900/85 text-zinc-100 border-white/15'
          }">
            <span class="relative flex h-1.5 w-1.5">
              <span class="animate-ping absolute inline-flex h-full w-full rounded-full ${product.mode === 'sow' ? 'bg-[#ffc3bb]' : 'bg-white'} opacity-80"></span>
              <span class="relative inline-flex rounded-full h-1.5 w-1.5 ${product.mode === 'sow' ? 'bg-[#ffc3bb]' : 'bg-white'}"></span>
            </span>
            <span>High Demand</span>
          </span>
        ` : ''}
      </div>

      <!-- Wishlist Heart Button: Top Right -->
      <button class="wishlist-btn absolute top-2 right-2 w-7 h-7 rounded-full bg-white/90 backdrop-blur-xs flex items-center justify-center text-zinc-700 hover:text-red-500 transition shadow-xs z-10 ${wishlisted ? 'text-red-500' : ''}" aria-label="${wishlisted ? 'Remove from wishlist' : 'Add to wishlist'}" aria-pressed="${wishlisted}">
        <svg class="w-4 h-4 stroke-[2]" fill="${wishlisted ? 'currentColor' : 'none'}" stroke="currentColor" viewBox="0 0 24 24">
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
      </button>

      <!-- Rating chip: Bottom Left (ONLY shown when genuine published reviews exist) -->
      ${Number(product.reviewCount || 0) > 0 && Number(product.rating || 0) > 0 ? `
        <div class="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-full bg-black/75 backdrop-blur-xs text-white font-headline text-[10px] font-bold flex items-center gap-1 shadow-xs">
          <svg class="w-3 h-3 text-amber-400 fill-current" viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
          <span>${Number(product.rating).toFixed(1)}</span>
        </div>
      ` : ''}
    </div>

    <!-- Product Details -->
    <div class="px-0.5 flex flex-col flex-1 min-w-0">
      <div class="flex items-center justify-between mb-0.5">
        <span class="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-headline">${product.mode === 'sow' ? 'SOW' : 'BEAR'}</span>
        <span class="text-[10px] text-zinc-400 font-medium">${product.category}</span>
      </div>

      <h2 class="text-xs sm:text-sm font-semibold text-zinc-900 line-clamp-1 hover:text-black min-w-0">
        <a href="${productHref}" class="card-product-link no-underline hover:no-underline text-zinc-900 hover:text-black block truncate">${product.name}</a>
      </h2>

      ${
        isComingSoon
          ? `<p class="text-[10px] text-zinc-400 font-medium mt-0.5 truncate">Coming Soon · Design preview</p>`
          : isPreorder
          ? `<p class="text-[10px] text-zinc-400 font-medium mt-0.5 truncate">Preorder${product.preorderDispatchWindow ? ` · ${product.preorderDispatchWindow}` : ''}</p>`
          : isStockout
          ? `<p class="text-[10px] text-zinc-400 font-medium mt-0.5 truncate">Out of stock</p>`
          : ''
      }

      <!-- Price Row -->
      <div class="flex items-baseline gap-1.5 mt-1 overflow-hidden">
        <span class="text-xs sm:text-sm font-bold text-zinc-950 font-headline shrink-0">₹${product.price.toLocaleString('en-IN')}</span>
        ${product.compareAtPrice ? `<span class="text-[10px] text-zinc-400 line-through shrink-0">₹${product.compareAtPrice.toLocaleString('en-IN')}</span>` : ''}
        ${discountPercent ? `<span class="text-[10px] font-bold shrink-0 ${product.mode === 'sow' ? 'text-[#80534C]' : 'text-green-700'}">${discountPercent}% off</span>` : ''}
      </div>

      <!-- Color Swatches Row (dedicated wrapping row with touch-safe hit area for 360px 2-col grids) -->
      <div class="mt-auto pt-2 border-t border-zinc-100 relative z-20 flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-2 min-h-[24px]" data-purpose="card-swatches">
          ${displayColours
            .map(
              (c, i) =>
                `<button type="button" class="card-swatch-btn w-5 h-5 rounded-full border-2 shrink-0 cursor-pointer touch-manipulation transition-transform active:scale-95 ${i === 0 ? 'border-zinc-900 ring-1 ring-zinc-900/30' : 'border-zinc-300'}" style="background-color:${c.hex}; touch-action: manipulation;" title="${c.name}" aria-label="Select colour ${c.name}" aria-pressed="${i === 0 ? 'true' : 'false'}" data-colour="${c.name}"></button>`
            )
            .join('')}
          ${extraColours > 0 ? `<span class="text-[10px] text-zinc-400 font-bold shrink-0">+${extraColours}</span>` : ''}
        </div>

        <div class="flex items-center justify-between">
          <button class="card-add-btn w-full px-2.5 py-1.5 rounded-full ${
            !canOrder
              ? 'bg-zinc-200 text-zinc-500 cursor-not-allowed'
              : product.mode === 'sow'
              ? 'bg-[#80534C] text-white hover:opacity-90 active:scale-95 cursor-pointer'
              : 'bg-black text-white hover:opacity-90 active:scale-95 cursor-pointer'
          } text-[10px] font-bold uppercase tracking-wider transition-all shadow-xs" type="button" ${!canOrder ? 'disabled' : ''}>
            ${isComingSoon ? 'COMING SOON' : isStockout ? 'OUT OF STOCK' : isPreorder ? '+ PREORDER' : '+ ADD TO BAG'}
          </button>
        </div>
      </div>
    </div>
  `;

  // Image fallback — replaces broken img with placeholder SVG safely
  const img = card.querySelector('img[data-fallback-name]');
  if (img) {
    img.addEventListener('error', () => {
      img.parentElement.innerHTML = makePlaceholderSVG(
        img.dataset.fallbackName,
        img.dataset.fallbackMode
      );
    });
  }

  // Wishlist click
  const wishlistBtn = card.querySelector('.wishlist-btn');
  wishlistBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const isNowWishlisted = toggleWishlist(product.id);
    const svg = wishlistBtn.querySelector('svg');
    animateHeart(wishlistBtn, isNowWishlisted);
    if (isNowWishlisted) {
      wishlistBtn.classList.add('text-red-500');
      wishlistBtn.setAttribute('aria-pressed', 'true');
      svg.setAttribute('fill', 'currentColor');
      showToast(`Saved "${product.name}" to wishlist`, 'info');
    } else {
      wishlistBtn.classList.remove('text-red-500');
      wishlistBtn.setAttribute('aria-pressed', 'false');
      svg.setAttribute('fill', 'none');
      showToast(`Removed from wishlist`, 'info');
    }
  });

  // Color swatch click -> switches card photo and carries selected colour to PDP link
  const swatchBtns = card.querySelectorAll('.card-swatch-btn');
  const productLinks = card.querySelectorAll('.card-product-link');
  swatchBtns.forEach((sw) => {
    // Prevent touch/pointer from bubbling to card links or hover handlers on 360px mobile
    ['pointerdown', 'touchstart'].forEach((evt) => {
      sw.addEventListener(evt, (e) => {
        e.stopPropagation();
      }, { passive: true });
    });
    sw.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextColour = sw.dataset.colour;
      if (!nextColour) return;
      selectedColour = nextColour;

      swatchBtns.forEach((b) => {
        b.classList.remove('border-zinc-900', 'ring-1', 'ring-zinc-900/30');
        b.classList.add('border-zinc-300');
        b.setAttribute('aria-pressed', 'false');
      });
      sw.classList.add('border-zinc-900', 'ring-1', 'ring-zinc-900/30');
      sw.classList.remove('border-zinc-300');
      sw.setAttribute('aria-pressed', 'true');

      const nextUrl = `#product/${product.slug}?colour=${encodeURIComponent(selectedColour)}`;
      productLinks.forEach((lnk) => lnk.setAttribute('href', nextUrl));

      const nextImgUrl = resolveCardImageForColour(selectedColour);
      if (img && nextImgUrl) {
        const nextAttrs = buildResponsiveImageAttrs(nextImgUrl, {
          widths: [240, 400, 640],
          sizes: '(max-width: 640px) 46vw, (max-width: 1024px) 31vw, 320px',
          defaultWidth: 400,
        });
        if (nextAttrs.srcset) {
          img.setAttribute('srcset', nextAttrs.srcset);
          img.setAttribute('sizes', nextAttrs.sizes);
        } else {
          img.removeAttribute('srcset');
          img.removeAttribute('sizes');
        }
        img.src = nextAttrs.src;
      }
    });
  });

  // Add to Bag / Preorder click -> Opens the responsive Quick-Add Bottom Sheet
  const addBtn = card.querySelector('.card-add-btn');
  addBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canOrder) return;
    cartAddFeedback(addBtn);
    openQuickAddSheet(product);
  });

  // 3D Card Tilt & Dynamic Light Sheen
  let cardRect = null;
  card.addEventListener('mouseenter', () => {
    cardRect = card.getBoundingClientRect();
  });

  card.addEventListener('mousemove', (e) => {
    if (!cardRect) cardRect = card.getBoundingClientRect();
    const x = (e.clientX - cardRect.left) / cardRect.width - 0.5;
    const y = (e.clientY - cardRect.top) / cardRect.height - 0.5;
    card.style.setProperty('--tilt-rx', `${-y * 14}deg`);
    card.style.setProperty('--tilt-ry', `${x * 14}deg`);
    card.style.setProperty('--sheen-x', `${e.clientX - cardRect.left}px`);
    card.style.setProperty('--sheen-y', `${e.clientY - cardRect.top}px`);
  });

  card.addEventListener('mouseleave', () => {
    cardRect = null;
    card.style.setProperty('--tilt-rx', '0deg');
    card.style.setProperty('--tilt-ry', '0deg');
  });

  return card;
}

export default { createProductCard, openQuickAddSheet };
