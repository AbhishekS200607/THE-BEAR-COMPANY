import { getMode, setMode, subscribe } from '../state/store.js';
import { getFeatured, getProducts, getNewArrivals, getAllActiveProducts, retryCatalogLoad } from '../services/productService.js';
import { createProductCard } from '../components/productCard.js';
import { getRecentlyViewedIds } from '../services/recentlyViewedService.js';
import { skeletonHome } from '../utils/skeletons.js';
import heroBearImg from '../assets/hero/hero-bear.webp';
import heroSowImg from '../assets/hero/hero-sow.webp';
import { Icons } from '../utils/icons.js';
import { buildResponsiveImageAttrs } from '../utils/imageUrl.js';
import { API_V1 } from '../config/api.js';

// Canonical asset URL resolver with static fallback support
const resolveAsset = (imported, staticPath) => {
  if (typeof imported === 'string' && imported.trim().length > 0) return imported;
  if (imported && typeof imported === 'object' && typeof imported.default === 'string') return imported.default;
  return staticPath;
};

const HERO_BEAR_SRC = resolveAsset(heroBearImg, '/assets/hero/hero-bear.webp');
const HERO_SOW_SRC = resolveAsset(heroSowImg, '/assets/hero/hero-sow.webp');

export async function render(container) {
  const currentMode = getMode();
  const isSow = currentMode === 'sow';

  const heroImageSrc = isSow ? HERO_SOW_SRC : HERO_BEAR_SRC;
  const heroFallbackPath = isSow ? '/assets/hero/hero-sow.webp' : '/assets/hero/hero-bear.webp';

  // Scope single canonical LCP preload to the active home hero URL
  let preloadLink = document.getElementById('hero-lcp-preload');
  if (!preloadLink) {
    preloadLink = document.createElement('link');
    preloadLink.id = 'hero-lcp-preload';
    preloadLink.rel = 'preload';
    preloadLink.as = 'image';
    preloadLink.type = 'image/webp';
    preloadLink.setAttribute('fetchpriority', 'high');
    document.head.appendChild(preloadLink);
  }
  preloadLink.href = heroImageSrc;

  // Dark editorial pill CTA button classes for light concrete hero
  const ctaBtnClasses = isSow
    ? 'inline-flex items-center gap-2 md:gap-2.5 px-4 py-2.5 md:px-6 md:py-3 rounded-full bg-[#2B211C] text-white text-[11px] sm:text-xs md:text-sm font-bold font-headline shadow-md hover:bg-black active:scale-[0.98] transition-[transform,shadow,background-color] will-change-transform cursor-pointer select-none no-underline whitespace-nowrap'
    : 'inline-flex items-center gap-2 md:gap-2.5 px-4 py-2.5 md:px-6 md:py-3 rounded-full bg-[#111111] text-white text-[11px] sm:text-xs md:text-sm font-bold font-headline shadow-md hover:bg-black active:scale-[0.98] transition-[transform,shadow,background-color] will-change-transform cursor-pointer select-none no-underline whitespace-nowrap';

  container.innerHTML = skeletonHome();

  const page = document.createElement('div');
  page.className = 'w-full flex flex-col pb-28 md:pb-12 overflow-x-hidden';

  const syncHeroTopOffset = () => {
    const headerEl = document.querySelector('#site-header header');
    const annBar = document.getElementById('header-announcement-bar');
    const isDesktop = window.innerWidth >= 768;

    if (isDesktop) {
      const annVisible = annBar && getComputedStyle(annBar).display !== 'none';
      const annHeight = annVisible ? Math.round(annBar.getBoundingClientRect().height) : 0;
      page.style.paddingTop = `${annHeight}px`;
    } else {
      const headerHeight = headerEl ? Math.round(headerEl.getBoundingClientRect().height) : 0;
      page.style.paddingTop = `${headerHeight}px`;
    }
  };
  syncHeroTopOffset();

  page.innerHTML = `
    <!-- Full-Bleed Editorial Hero Section -->
    <section class="relative w-full mb-4 md:mb-8">
      <div class="relative w-full overflow-hidden bg-[#DDD3C7] flex flex-col md:flex-row md:items-center md:justify-between min-h-[540px] sm:min-h-[580px] md:min-h-[86vh] lg:min-h-[89vh]" id="campaign-banner">
        <!-- Hero Background Photo (Continuous edge-to-edge on both mobile and desktop) -->
        <div class="absolute inset-0 h-full w-full overflow-hidden bg-[#D5C9BC]">
          <img
            src="${heroImageSrc}"
            alt="${isSow ? 'SOW Good Things Take Reps Oversized Tee' : 'BEAR Built For More Oversized Tee'}"
            class="w-full h-full object-cover object-[46%_10%] sm:object-[48%_10%] md:object-[52%_14%] transition-opacity duration-300"
            id="hero-bg-img"
            fetchpriority="high"
            loading="eager"
            decoding="async"
            onerror="this.onerror=null; this.src='${heroFallbackPath}';"
          />
          <!-- Subtle left-side concrete readability feather -->
          <div class="block absolute inset-0 pointer-events-none" style="background: linear-gradient(to right, rgba(221, 211, 199, 0.55) 0%, rgba(221, 211, 199, 0.15) 34%, rgba(221, 211, 199, 0) 52%);"></div>
        </div>

        <!-- Hero Content Overlay (Left editorial copy + Lower-right/Far-right product preview) -->
        <div class="relative z-10 w-full max-w-[1440px] mx-auto px-4 sm:px-6 md:px-12 lg:px-16 pt-12 pb-5 md:py-0 md:pt-14 flex flex-col justify-between md:flex-row md:items-center md:justify-between gap-4 md:gap-6 bg-transparent flex-1">
          <!-- LEFT: Two-line condensed headline, subtext & dark pill CTA -->
          <div class="flex flex-col items-start text-left max-w-[58%] sm:max-w-[54%] md:max-w-[46%] lg:max-w-[42%]">
            <h1 class="hero-condensed-display uppercase text-[#111111] text-[42px] sm:text-[50px] md:text-[80px] lg:text-[100px]" id="hero-title">
              ${isSow ? '<span class="block">GOOD THINGS</span><span class="block">TAKE REPS.</span>' : '<span class="block">BUILT FOR</span><span class="block">MORE.</span>'}
            </h1>

            <p class="text-xs sm:text-sm md:text-base lg:text-lg text-[#1F1D1B] font-medium mt-2 md:mt-3 mb-3.5 md:mb-5 max-w-[190px] sm:max-w-xs md:max-w-sm leading-snug" id="hero-subtitle">
              ${isSow ? 'Oversized gymwear from SOW.' : 'Oversized gymwear by BEAR.'}
            </p>

            <a
              href="#collection"
              class="${ctaBtnClasses}"
              id="hero-shop-collection-cta"
            >
              <span>Explore the Collection</span>
              <span class="flex items-center justify-center">${Icons.arrowRight}</span>
            </a>
          </div>

          <!-- LOWER-RIGHT (mobile) / FAR-RIGHT (desktop): Compact Square Product Preview Card -->
          <div class="flex items-end justify-end self-end md:self-auto md:pt-20" id="hero-preview-slot">
            <a
              href="#collection"
              id="hero-preview-card"
              class="group flex flex-col items-start w-[116px] sm:w-[132px] md:w-[168px] lg:w-[190px] no-underline"
            >
              <div class="w-full aspect-square rounded-lg md:rounded-xl border border-black/35 overflow-hidden bg-[#D5C9BC]/60 shrink-0 shadow-xs">
                <div class="w-full h-full animate-pulse bg-[#CBBFB2]" id="hero-preview-img-wrap"></div>
              </div>
              <div class="mt-1.5 md:mt-2.5 text-left w-full min-w-0">
                <p class="font-headline text-[11px] sm:text-xs md:text-sm font-bold text-[#111111] truncate" id="hero-preview-title">
                  ${isSow ? 'Good Things Take Reps Oversized Tee' : 'Warrior Oversized Tee'}
                </p>
                <p class="text-[10px] sm:text-[11px] md:text-xs text-[#4A433C] font-medium mt-0.5" id="hero-preview-status">
                  Loading...
                </p>
              </div>
            </a>
          </div>
        </div>
      </div>
    </section>

    <!-- Collection Section Heading (visible at bottom of initial desktop viewport) -->
    <div class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-4 md:mb-6">
      <h2 class="font-headline text-xl md:text-2xl font-extrabold tracking-tight text-zinc-950">
        ${isSow ? 'The SOW Collection' : 'The BEAR Collection'}
      </h2>
    </div>

    <!-- Category Matrix -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-6 md:mb-space-2xl">
      <div class="flex items-end justify-between mb-3 md:mb-space-lg">
        <div>
          <p class="text-[10px] md:text-xs text-zinc-400 uppercase tracking-widest font-bold font-headline">ARCHITECTURE OF GEAR</p>
          <h2 class="font-headline text-lg md:text-2xl text-zinc-950 uppercase tracking-tight font-bold">
            ${isSow ? 'SOW Silhouettes' : 'Category Matrix'}
          </h2>
        </div>
        <a href="#collection" class="text-xs text-zinc-700 hover:text-black transition-colors inline-flex items-center gap-1 font-bold uppercase font-headline">
          Explore All <span>${Icons.northEast}</span>
        </a>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-gutter-desktop" id="home-category-grid">
        ${[1, 2, 3, 4].map(() => `
          <div class="animate-pulse rounded-xl sm:rounded-2xl bg-white p-3 pb-4 sm:p-4 sm:pb-5 border border-zinc-200/80 flex flex-col items-center">
            <div class="w-full aspect-square rounded-lg sm:rounded-xl bg-zinc-100 mb-2"></div>
            <div class="h-3 bg-zinc-100 rounded w-2/3 mt-1.5"></div>
            <div class="h-2.5 bg-zinc-100 rounded w-1/2 mt-1"></div>
          </div>
        `).join('')}
      </div>
    </section>

    <!-- New Arrivals Section -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-8 md:mb-space-2xl" id="home-new-arrivals-section">
      <div class="flex items-end justify-between mb-3 md:mb-space-lg">
        <div>
          <div class="flex items-center gap-1.5 text-zinc-400 mb-0.5">
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${isSow ? 'bg-[#80534C] text-white border-[#80534C]/20' : 'bg-zinc-950 text-white border-white/10'} text-[9px] uppercase font-bold tracking-wider font-headline border">
              <span class="w-1.5 h-1.5 rounded-full ${isSow ? 'bg-[#ffc3bb]' : 'bg-white'} animate-pulse"></span>
              <span>JUST DROPPED</span>
            </span>
            <span>•</span>
            <span class="text-[10px] md:text-xs text-zinc-500 uppercase font-bold font-headline">LATEST 14-DAY RELEASES</span>
          </div>
          <h2 class="font-headline text-lg md:text-2xl text-zinc-950 uppercase font-bold tracking-tight">
            ${isSow ? 'SOW New Arrivals' : 'New Arrivals'}
          </h2>
        </div>
        <a href="#collection" class="text-xs font-bold text-zinc-700 hover:text-black uppercase font-headline inline-flex items-center gap-1">
          Explore All <span>${Icons.chevronRight}</span>
        </a>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4" id="home-new-arrivals-grid">
        ${[1, 2, 3, 4]
          .map(
            () => `
          <div class="animate-pulse bg-white rounded-xl sm:rounded-2xl p-2.5 sm:p-3 border border-zinc-200/80 flex flex-col">
            <div class="w-full aspect-[4/5] bg-zinc-100 rounded-lg sm:rounded-xl mb-3"></div>
            <div class="h-3 bg-zinc-100 rounded w-2/3 mb-2"></div>
            <div class="h-3 bg-zinc-100 rounded w-1/3 mb-4"></div>
            <div class="h-6 bg-zinc-100 rounded-full w-full mt-auto"></div>
          </div>
        `
          )
          .join('')}
      </div>
    </section>

    <!-- Engineered Drops -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-8 md:mb-space-2xl" id="core-drops-section">
      <div class="flex items-end justify-between mb-3 md:mb-space-lg">
        <div>
          <div class="flex items-center gap-1.5 text-zinc-400 mb-0.5">
            <span class="text-[10px] md:text-xs uppercase tracking-wider font-bold font-headline">
              ${isSow ? 'SOW CORE PIECES' : 'BEAR CORE COLLECTION'}
            </span>
            <span>•</span>
            <span class="text-[10px] md:text-xs text-green-700 uppercase font-bold font-headline">IN STOCK</span>
          </div>
          <h2 class="font-headline text-lg md:text-2xl text-zinc-950 uppercase font-bold tracking-tight">
            ${isSow ? 'SOW Engineered Drops' : 'Engineered Drops'}
          </h2>
        </div>
        <a href="#collection" class="text-xs font-bold text-zinc-700 hover:text-black uppercase font-headline inline-flex items-center gap-1">
          View All <span>${Icons.chevronRight}</span>
        </a>
      </div>

      <!-- Core Drops Products Grid with initial Loading Skeletons -->
      <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4" id="home-primary-grid">
        ${[1, 2, 3, 4]
          .map(
            () => `
          <div class="animate-pulse bg-white rounded-xl sm:rounded-2xl p-2.5 sm:p-3 border border-zinc-200/80 flex flex-col">
            <div class="w-full aspect-[4/5] bg-zinc-100 rounded-lg sm:rounded-xl mb-3"></div>
            <div class="h-3 bg-zinc-100 rounded w-2/3 mb-2"></div>
            <div class="h-3 bg-zinc-100 rounded w-1/3 mb-4"></div>
            <div class="h-6 bg-zinc-100 rounded-full w-full mt-auto"></div>
          </div>
        `
          )
          .join('')}
      </div>
    </section>

    <!-- Technical Value Props -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-8 md:mb-space-2xl">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-gutter-desktop">
        <div class="p-4 md:p-space-lg rounded-xl bg-white shadow-xs flex items-start gap-3 border border-zinc-200/80">
          <div class="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center text-black flex-shrink-0">
            ${Icons.shipping}
          </div>
          <div>
            <h3 class="font-headline text-xs sm:text-sm text-zinc-900 uppercase font-bold mb-0.5">Standard Courier Shipping</h3>
            <p class="text-xs text-zinc-500 leading-relaxed">
              We ship through standard courier partners such as DTDC. Delivery availability, shipping charges, and timing are confirmed on WhatsApp.
            </p>
          </div>
        </div>

        <div class="p-4 md:p-space-lg rounded-xl bg-white shadow-xs flex items-start gap-3 border border-zinc-200/80">
          <div class="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center text-black flex-shrink-0">
            ${Icons.chat}
          </div>
          <div>
            <h3 class="font-headline text-xs sm:text-sm text-zinc-900 uppercase font-bold mb-0.5">1-Tap WhatsApp Checkout</h3>
            <p class="text-xs text-zinc-500 leading-relaxed">
              Instant order requests, direct verification, and live dispatch updates on WhatsApp.
            </p>
          </div>
        </div>

        <div class="p-4 md:p-space-lg rounded-xl bg-white shadow-xs flex items-start gap-3 border border-zinc-200/80">
          <div class="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center text-black flex-shrink-0">
            ${Icons.exchange}
          </div>
          <div>
            <h3 class="font-headline text-xs sm:text-sm text-zinc-900 uppercase font-bold mb-0.5">Doorstep Exchange Support</h3>
            <p class="text-xs text-zinc-500 leading-relaxed">
              Seamless 7-day doorstep size swaps coordinated directly via WhatsApp support.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- Recently Viewed Section -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-12 md:mb-space-2xl hidden" id="home-recent-section">
      <div class="mb-6 flex items-center justify-between">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400 font-headline mb-0.5">CONTINUE BROWSING</p>
          <h2 class="font-headline text-2xl font-extrabold uppercase text-zinc-950 tracking-tight">Recently Viewed</h2>
        </div>
        <a href="#collection" class="text-xs font-bold uppercase tracking-wider text-black underline font-headline hover:text-zinc-600">Browse All</a>
      </div>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4" id="home-recent-grid"></div>
    </section>

    <!-- Priority Release Newsletter -->
    <section class="w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-12 md:mb-space-2xl">
      <div class="w-full bg-white p-5 md:p-space-xl rounded-xl shadow-xs flex flex-col lg:flex-row items-center justify-between gap-4 border border-zinc-200/80">
        <div class="space-y-1 text-center lg:text-left">
          <h3 class="font-headline text-base md:text-xl text-zinc-950 uppercase font-bold">Gain Priority Drop Access</h3>
          <p class="text-xs text-zinc-500">Limited batch drops sell out quickly. Receive priority release notifications.</p>
        </div>
        <div class="w-full lg:w-auto flex-1 max-w-md">
          <form class="flex items-center bg-zinc-100 p-1 rounded-full shadow-inner border border-zinc-200" id="newsletter-form">
            <input class="flex-1 bg-transparent px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none" placeholder="Enter your 10-digit WhatsApp number" required type="tel" inputmode="numeric" pattern="[0-9]{10}" />
            <button class="px-4 py-1.5 rounded-full ${isSow ? 'bg-[#80534C]' : 'bg-black'} text-white text-[11px] uppercase font-bold font-headline transition-opacity hover:opacity-90" type="submit">
              SUBSCRIBE
            </button>
          </form>
          <p class="text-xs text-green-700 mt-2 text-center lg:text-left hidden" id="newsletter-success">✓ You are registered for priority release access.</p>
        </div>
      </div>
    </section>
  `;

  container.innerHTML = '';
  container.appendChild(page);

  // Await product fetching in parallel and cleanly replace skeletons; show Retry state on API failure
  async function loadHomeCatalog() {
    const newArrivalsGrid = page.querySelector('#home-new-arrivals-grid');
    const newArrivalsSection = page.querySelector('#home-new-arrivals-section');
    const primaryGrid = page.querySelector('#home-primary-grid');
    const coreDropsSection = page.querySelector('#core-drops-section');

    try {
      const [activeProducts, newArrivalProducts, allActive, heroRes] = await Promise.all([
        getProducts(currentMode),
        getNewArrivals(currentMode),
        getAllActiveProducts(),
        fetch(`${API_V1}/homepage-hero`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      const heroConfig = heroRes?.success && heroRes.data ? heroRes.data[currentMode] : null;
      if (heroConfig) {
        const bgImg = page.querySelector('#hero-bg-img');
        const isMobileVp = window.innerWidth < 768;
        const desiredBg = (isMobileVp && heroConfig.mobileHeroImage) ? heroConfig.mobileHeroImage : heroConfig.heroImage;
        if (bgImg && desiredBg && bgImg.getAttribute('src') !== desiredBg) {
          bgImg.src = desiredBg;
        }
        const hTitle = page.querySelector('#hero-title');
        if (hTitle && (heroConfig.headlineLine1 || heroConfig.headlineLine2)) {
          hTitle.innerHTML = '';
          const s1 = document.createElement('span');
          s1.className = 'block';
          s1.textContent = heroConfig.headlineLine1 || '';
          const s2 = document.createElement('span');
          s2.className = 'block';
          s2.textContent = heroConfig.headlineLine2 || '';
          hTitle.appendChild(s1);
          hTitle.appendChild(s2);
        }
        const hSub = page.querySelector('#hero-subtitle');
        if (hSub && heroConfig.description) hSub.textContent = heroConfig.description;
        const hCta = page.querySelector('#hero-shop-collection-cta span:first-child');
        if (hCta && heroConfig.ctaLabel) hCta.textContent = heroConfig.ctaLabel;
      }

      const inStockProducts = activeProducts.filter((p) => !p.isComingSoon && !p.isPreorder && !p.isStockout);
      const preorderProducts = activeProducts.filter((p) => p.isPreorder);
      const comingSoonProducts = activeProducts.filter((p) => p.isComingSoon);

      // Hydrate far-right Hero Product Preview Card from published hero settings + live product data
      const previewSlot = page.querySelector('#hero-preview-slot');
      const previewCard = page.querySelector('#hero-preview-card');
      const previewImgWrap = page.querySelector('#hero-preview-img-wrap');
      const previewTitle = page.querySelector('#hero-preview-title');
      const previewStatus = page.querySelector('#hero-preview-status');

      if (previewSlot && previewCard) {
        const showBox = heroConfig ? heroConfig.showFeaturedProduct !== false : true;
        const targetPreview = heroConfig
          ? (allActive.find((p) => heroConfig.featuredProductId && p.id === heroConfig.featuredProductId) ||
             allActive.find((p) => heroConfig.featuredProductSlug && p.slug === heroConfig.featuredProductSlug) ||
             null)
          : (activeProducts.find((p) =>
              isSow
                ? p.name.toLowerCase().includes('good things take reps')
                : p.name.toLowerCase().includes('warrior')
            ) || null);

        if (!showBox || !targetPreview) {
          previewSlot.classList.add('hidden');
        } else {
          previewSlot.classList.remove('hidden');
          const previewColour = heroConfig?.featuredColour || targetPreview.colours?.[0]?.name || 'Standard';
          const colourGallery = targetPreview.imagesByColour?.[previewColour] || targetPreview.images || [];
          const fallbackProductImg = targetPreview.primaryImageByColour?.[previewColour] || colourGallery[0] || targetPreview.images?.[0] || '';
          const previewImgUrl = (heroConfig?.productBoxImage && heroConfig.productBoxImage.trim()) || fallbackProductImg;
          const previewImgAttrs = buildResponsiveImageAttrs(previewImgUrl, {
            widths: [200, 320, 480],
            sizes: '(max-width: 768px) 116px, 190px',
            defaultWidth: 320,
          });
          previewCard.setAttribute(
            'href',
            `#product/${targetPreview.slug}${previewColour && previewColour !== 'Standard' ? `?colour=${encodeURIComponent(previewColour)}` : ''}`
          );
          if (previewImgWrap && previewImgAttrs.src) {
            previewImgWrap.className = 'w-full h-full bg-[#E8DFD5]/80 flex items-center justify-center p-1';
            previewImgWrap.innerHTML = `<img src="${previewImgAttrs.src}" ${previewImgAttrs.srcset ? `srcset="${previewImgAttrs.srcset}" sizes="${previewImgAttrs.sizes}"` : ''} alt="${targetPreview.name}" class="w-full h-full object-contain group-hover:scale-105 transition-transform duration-300" loading="eager" decoding="async" onerror="if(this.src!=='${previewImgAttrs.fallbackSrc}'){this.removeAttribute('srcset');this.src='${previewImgAttrs.fallbackSrc}';}" />`;
          }
          if (previewTitle) previewTitle.textContent = (heroConfig?.captionOverride && heroConfig.captionOverride.trim()) || targetPreview.name;
          if (previewStatus) {
            previewStatus.textContent = targetPreview.isComingSoon
              ? 'Coming Soon'
              : targetPreview.isPreorder
              ? 'Preorder'
              : targetPreview.isStockout
              ? 'Out of stock'
              : 'In Stock';
          }
        }
      }

      // Populate Category Matrix with 4 distinct boxes and 4 unique real product images
      const categoryGrid = page.querySelector('#home-category-grid');
      if (categoryGrid) {
        const tshirts = activeProducts.filter((p) => (p.category || '').toLowerCase().includes('t-shirt'));
        const oversized = activeProducts.filter((p) => (p.name || '').toLowerCase().includes('oversized'));
        const tanks = activeProducts.filter((p) => (p.category || '').toLowerCase().includes('tank') || (p.name || '').toLowerCase().includes('vest'));
        const graphics = activeProducts.filter((p) => {
          const n = (p.name || '').toLowerCase();
          return n.includes('warrior') || n.includes('progress') || n.includes('mascot') || n.includes('24/7') || n.includes('ringer');
        });

        const candidateBoxes = isSow
          ? [
              { title: 'T-Shirts', filter: 't-shirts', items: tshirts },
              { title: 'Oversized Tees', filter: 'oversized', items: oversized },
              { title: 'Ringer & Graphic', filter: 'graphic', items: graphics },
              { title: 'All SOW Drops', filter: 'all', items: activeProducts },
            ]
          : [
              { title: 'T-Shirts', filter: 't-shirts', items: tshirts },
              { title: 'Oversized Tees', filter: 'oversized', items: oversized },
              { title: 'Vests & Tanks', filter: 'vests', items: tanks },
              { title: 'Graphic Drops', filter: 'graphic', items: graphics },
            ];

        const usedImages = new Set();
        const allPoolImages = activeProducts.flatMap((p) => p.images || []).filter(Boolean);

        function pickUniqueImage(items) {
          // Try primary image of each matching product first
          for (const p of items) {
            for (const url of (p.images || [])) {
              if (url && !usedImages.has(url)) {
                usedImages.add(url);
                return url;
              }
            }
          }
          // Fallback to any unused image in the active mode's catalogue
          for (const url of allPoolImages) {
            if (!usedImages.has(url)) {
              usedImages.add(url);
              return url;
            }
          }
          return items[0]?.images?.[0] || allPoolImages[0] || '';
        }

        const boxes = candidateBoxes.map((cat) => {
          const items = cat.items.length > 0 ? cat.items : activeProducts;
          const uniqueUrl = pickUniqueImage(items);
          const allComingSoon = items.length > 0 && items.every((p) => p.isComingSoon);
          const allPreorder = items.length > 0 && items.every((p) => p.isPreorder);
          const allStockout = items.length > 0 && items.every((p) => p.isStockout);
          const statusTag = allComingSoon ? 'Coming Soon' : allPreorder ? 'Preorder' : allStockout ? 'Out of stock' : '';
          const countLabel =
            cat.items.length > 0
              ? `${cat.items.length} ${cat.items.length === 1 ? 'Design' : 'Designs'}${statusTag ? ` · ${statusTag}` : ''}`
              : 'Coming Soon';
          return { ...cat, uniqueUrl, statusTag, countLabel };
        });

        categoryGrid.innerHTML = boxes
          .map((cat) => {
            const img = buildResponsiveImageAttrs(cat.uniqueUrl, {
              widths: [200, 320, 480],
              sizes: '(max-width: 768px) 44vw, 280px',
              defaultWidth: 320,
            });
            return `
              <a href="#collection?category=${encodeURIComponent(cat.filter)}" class="group relative rounded-xl sm:rounded-2xl bg-white p-3 pb-4 sm:p-4 sm:pb-5 shadow-xs hover:shadow-md transition-[transform,shadow] duration-300 ease-out hover:-translate-y-1 will-change-transform flex flex-col items-center border border-zinc-200/80 no-underline">
                <div class="relative w-full aspect-square rounded-lg sm:rounded-xl overflow-hidden bg-zinc-100 mb-2">
                  ${img.src ? `<img src="${img.src}" ${img.srcset ? `srcset="${img.srcset}" sizes="${img.sizes}"` : ''} alt="${cat.title}" width="320" height="320" loading="lazy" decoding="async" onerror="if(this.src!=='${img.fallbackSrc}'){this.removeAttribute('srcset');this.src='${img.fallbackSrc}';}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 will-change-transform rounded-lg sm:rounded-xl" />` : ''}
                  ${cat.statusTag ? `<span class="absolute top-2 left-2 px-2 py-0.5 rounded-full ${isSow ? 'bg-[#332923]/90 text-[#FAF7F5]' : 'bg-zinc-950/90 text-white'} font-headline text-[8.5px] uppercase font-bold tracking-wider">${cat.statusTag}</span>` : ''}
                </div>
                <div class="w-full pt-1.5 flex flex-col items-center justify-center text-center min-w-0">
                  <h3 class="font-headline text-xs sm:text-sm text-zinc-900 uppercase font-bold tracking-wide truncate w-full text-center">${cat.title}</h3>
                  <p class="text-[11px] text-zinc-500 font-medium truncate w-full text-center mt-0.5">${cat.countLabel}</p>
                </div>
              </a>
            `;
          })
          .join('');
      }

      if (newArrivalsGrid) {
        newArrivalsGrid.innerHTML = '';
        const regularNew = (newArrivalProducts || []).filter((p) => !p.isComingSoon && !p.isStockout);
        if (regularNew.length > 0) {
          regularNew.slice(0, 4).forEach((p) => {
            newArrivalsGrid.appendChild(createProductCard(p));
          });
        } else if (newArrivalsSection) {
          newArrivalsSection.classList.add('hidden');
        }
      }

      if (primaryGrid) {
        primaryGrid.innerHTML = '';
        if (inStockProducts.length > 0) {
          inStockProducts.slice(0, 8).forEach((p) => {
            primaryGrid.appendChild(createProductCard(p));
          });
        } else if (coreDropsSection) {
          coreDropsSection.classList.add('hidden');
        }
      }

      let lastInsertedAnchor = coreDropsSection;

      // Separate Preorder section
      let preorderSection = page.querySelector('#home-preorder-section');
      if (preorderProducts.length > 0) {
        if (!preorderSection && lastInsertedAnchor) {
          preorderSection = document.createElement('section');
          preorderSection.id = 'home-preorder-section';
          preorderSection.className = 'w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-8 md:mb-space-2xl';
          preorderSection.innerHTML = `
            <div class="flex items-end justify-between mb-3 md:mb-space-lg">
              <div>
                <div class="flex items-center gap-1.5 text-zinc-400 mb-0.5">
                  <span class="text-[10px] md:text-xs uppercase tracking-wider font-bold font-headline">MADE TO ORDER</span>
                  <span>•</span>
                  <span class="text-[10px] md:text-xs text-zinc-600 uppercase font-bold font-headline">PREORDER</span>
                </div>
                <h2 class="font-headline text-lg md:text-2xl text-zinc-950 uppercase font-bold tracking-tight">
                  ${isSow ? 'SOW Preorder' : 'BEAR Preorder'}
                </h2>
              </div>
              <a href="#collection" class="text-xs font-bold text-zinc-700 hover:text-black uppercase font-headline inline-flex items-center gap-1">
                View All <span>${Icons.chevronRight}</span>
              </a>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4" id="home-preorder-grid"></div>
          `;
          lastInsertedAnchor.insertAdjacentElement('afterend', preorderSection);
        }
        if (preorderSection) lastInsertedAnchor = preorderSection;
        const poGrid = preorderSection?.querySelector('#home-preorder-grid');
        if (poGrid) {
          poGrid.innerHTML = '';
          preorderProducts.slice(0, 8).forEach((p) => poGrid.appendChild(createProductCard(p)));
        }
      }

      // Separate Coming Soon Design Previews section
      let comingSoonSection = page.querySelector('#home-coming-soon-section');
      if (comingSoonProducts.length > 0) {
        if (!comingSoonSection && lastInsertedAnchor) {
          comingSoonSection = document.createElement('section');
          comingSoonSection.id = 'home-coming-soon-section';
          comingSoonSection.className = 'w-full max-w-[1360px] mx-auto px-4 md:px-gutter-desktop mb-8 md:mb-space-2xl';
          comingSoonSection.innerHTML = `
            <div class="flex items-end justify-between mb-3 md:mb-space-lg">
              <div>
                <div class="flex items-center gap-1.5 text-zinc-400 mb-0.5">
                  <span class="text-[10px] md:text-xs uppercase tracking-wider font-bold font-headline">DESIGN PREVIEW</span>
                  <span>•</span>
                  <span class="text-[10px] md:text-xs text-zinc-600 uppercase font-bold font-headline">COMING SOON</span>
                </div>
                <h2 class="font-headline text-lg md:text-2xl text-zinc-950 uppercase font-bold tracking-tight">
                  ${isSow ? 'SOW Coming Soon' : 'BEAR Coming Soon'}
                </h2>
              </div>
              <a href="#collection" class="text-xs font-bold text-zinc-700 hover:text-black uppercase font-headline inline-flex items-center gap-1">
                Preview All <span>${Icons.chevronRight}</span>
              </a>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4" id="home-coming-soon-grid"></div>
          `;
          lastInsertedAnchor.insertAdjacentElement('afterend', comingSoonSection);
        }
        const csGrid = comingSoonSection?.querySelector('#home-coming-soon-grid');
        if (csGrid) {
          csGrid.innerHTML = '';
          comingSoonProducts.slice(0, 8).forEach((p) => csGrid.appendChild(createProductCard(p)));
        }
      }

      // Populate Recently Viewed Products from active live catalogue only
      const recentSection = page.querySelector('#home-recent-section');
      const recentGrid = page.querySelector('#home-recent-grid');
      const recentIds = getRecentlyViewedIds();

      if (recentSection && recentGrid && recentIds.length > 0) {
        const recentProducts = allActive.filter((p) => recentIds.includes(p.id)).slice(0, 4);
        if (recentProducts.length > 0) {
          recentSection.classList.remove('hidden');
          recentGrid.innerHTML = '';
          recentProducts.forEach((p) => {
            recentGrid.appendChild(createProductCard(p));
          });
        }
      }
    } catch {
      if (newArrivalsSection) newArrivalsSection.classList.add('hidden');
      if (primaryGrid) {
        primaryGrid.innerHTML = `
          <div class="col-span-2 md:col-span-3 lg:col-span-4 py-12 px-6 rounded-2xl border border-zinc-200 bg-white text-center">
            <p class="font-headline text-sm font-bold uppercase text-zinc-950 mb-1">Unable to load catalogue</p>
            <p class="text-xs text-zinc-500 mb-4">Please check your connection and try again.</p>
            <button type="button" id="retry-home-catalog-btn" class="px-6 py-2.5 rounded-full bg-black text-white text-xs font-bold uppercase font-headline cursor-pointer">
              Retry Loading
            </button>
          </div>
        `;
        primaryGrid.querySelector('#retry-home-catalog-btn')?.addEventListener('click', async () => {
          primaryGrid.innerHTML = '<div class="col-span-2 md:col-span-3 lg:col-span-4 py-10 text-center text-xs text-zinc-500">Retrying...</div>';
          try {
            await retryCatalogLoad();
          } catch { /* handled by loadHomeCatalog */ }
          loadHomeCatalog();
        });
      }
    }
  }

  await loadHomeCatalog();

  // Newsletter submission
  const nlForm = page.querySelector('#newsletter-form');
  const nlSuccess = page.querySelector('#newsletter-success');
  nlForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailInput = nlForm.querySelector('input[type="email"]');
    const email = emailInput?.value?.trim() || '';
    if (!email) return;
    const btn = nlForm.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const { API_V1 } = await import('../config/api.js');
      const { showToast } = await import('../components/toast.js');
      const res = await fetch(`${API_V1}/forms/newsletter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        showToast(json.error?.message || 'Could not subscribe right now. Please try again.', 'error');
        if (btn) btn.disabled = false;
        return;
      }
      nlForm.style.display = 'none';
      nlSuccess?.classList.remove('hidden');
    } catch {
      const { showToast } = await import('../components/toast.js');
      showToast('Could not subscribe right now. Please try again.', 'error');
      if (btn) btn.disabled = false;
    }
  });

  // Keep hero flush against the announcement bar (desktop) or mobile header on resize/promo updates
  syncHeroTopOffset();
  const headerEl = document.querySelector('#site-header header');
  const resizeObserver = typeof ResizeObserver !== 'undefined' && headerEl
    ? new ResizeObserver(() => syncHeroTopOffset())
    : null;
  if (resizeObserver && headerEl) {
    resizeObserver.observe(headerEl);
  }
  window.addEventListener('resize', syncHeroTopOffset, { passive: true });

  return () => {
    resizeObserver?.disconnect();
    window.removeEventListener('resize', syncHeroTopOffset);
  };
}

export default { render };
