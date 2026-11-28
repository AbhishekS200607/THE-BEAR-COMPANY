/**
 * BEAR Store — Main Application Entry Point
 * SPA Router, Layout Initializer & Mode State Manager
 */

import { getMode, setMode, subscribe } from './state/store.js';
import { invalidateProductCaches } from './services/productService.js';
import { hasConsent } from './services/cookieService.js';
import { mount as mountAnnouncement } from './components/announcementBar.js';
import { mount as mountHeader } from './components/header.js';
import { mount as mountFooter } from './components/footer.js';
import { mount as mountToast } from './components/toast.js';
import { initLoadingBar, startLoading, completeLoading } from './components/loadingBar.js';
import { mountScrollToTop } from './components/scrollToTop.js';
import { mountFloatingWhatsApp } from './components/floatingWhatsApp.js';
import { setPageMeta } from './utils/seo.js';
import { initAnimations, initPageAnimations } from './utils/animations.js';
import './styles/animations.css';


// DOM Containers
const announcementContainer = document.getElementById('announcement-bar');
const headerContainer = document.getElementById('site-header');
const pageContainer = document.getElementById('page-content');
const footerContainer = document.getElementById('site-footer');
const cartDrawerContainer = document.getElementById('cart-drawer-root');
const searchOverlayContainer = document.getElementById('search-overlay-root');
const toastContainer = document.getElementById('toast-root');
const cookieBannerContainer = document.getElementById('cookie-banner-root');

// Current route teardown/cleanups
let currentRouteCleanup = null;

// Mode Curtain Overlay element
let modeCurtain = null;

function triggerModeCurtain() {
  if (!modeCurtain) {
    modeCurtain = document.createElement('div');
    modeCurtain.className = 'mode-curtain-overlay';
    document.body.appendChild(modeCurtain);
  }
  modeCurtain.classList.add('active');
  setTimeout(() => {
    modeCurtain.classList.remove('active');
  }, 240);
}

/**
 * Route table definition
 */
async function router(options = {}) {
  startLoading();

  if (currentRouteCleanup && typeof currentRouteCleanup === 'function') {
    currentRouteCleanup();
    currentRouteCleanup = null;
  }

  const rawHash = window.location.hash || '';
  const hash = rawHash.replace(/^#\/?/, '');
  const [path, queryString] = hash.split('?');

  // Scroll to top on standard navigation, retain position when switching mode
  if (!options.preserveScroll) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // Trigger smooth enter transition animation
  if (pageContainer) {
    pageContainer.classList.remove('page-transition-active');
    void pageContainer.offsetWidth; // trigger reflow
    pageContainer.classList.add('page-transition-active');
  }

  // Generic skeleton for simple content pages — shown instantly before lazy import
  function showPageSkeleton() {
    pageContainer.innerHTML = `
      <div class="min-h-screen px-4 pt-24 pb-16 max-w-4xl mx-auto animate-pulse">
        <div class="h-3 bg-zinc-200 rounded w-24 mb-6"></div>
        <div class="h-8 bg-zinc-200 rounded w-2/3 mb-3"></div>
        <div class="h-4 bg-zinc-200 rounded w-1/2 mb-10"></div>
        <div class="space-y-3">
          <div class="h-3 bg-zinc-200 rounded w-full"></div>
          <div class="h-3 bg-zinc-200 rounded w-5/6"></div>
          <div class="h-3 bg-zinc-200 rounded w-4/6"></div>
          <div class="h-3 bg-zinc-200 rounded w-full"></div>
          <div class="h-3 bg-zinc-200 rounded w-3/4"></div>
        </div>
        <div class="mt-10 space-y-3">
          <div class="h-3 bg-zinc-200 rounded w-full"></div>
          <div class="h-3 bg-zinc-200 rounded w-5/6"></div>
          <div class="h-3 bg-zinc-200 rounded w-2/3"></div>
        </div>
      </div>
    `;
  }

  try {
    // Route matching
    if (!path || path === '' || path === 'home') {
      const mode = getMode();
      setPageMeta({
        title: mode === 'sow' ? 'SOW. by BEAR — Women\'s Luxury Activewear' : 'BEAR. — Built For More',
        description: 'Engineered activewear, oversized tees, and training essentials. WhatsApp-assisted ordering and standard courier delivery.',
      });
      const { render } = await import('./pages/home.js');
      currentRouteCleanup = await render(pageContainer) || null;
    } else if (path === 'collection') {
      const mode = getMode();
      setPageMeta({
        title: mode === 'sow' ? 'SOW. Collection — Women\'s Athletic' : 'BEAR. — Performance Collection',
        description: 'Explore the complete high-performance activewear collection for athletic training and daily discipline.',
      });
      const { render } = await import('./pages/collection.js');
      currentRouteCleanup = await render(pageContainer) || null;
    } else if (path.startsWith('product/')) {
      const slug = path.replace('product/', '');
      setPageMeta({
        title: 'BEAR. — Product Details',
        description: 'Technical activewear engineered with moisture-wicking polymers and ergonomic stretch fit.',
      });
      // Show skeleton immediately so the page doesn't appear frozen
      pageContainer.innerHTML = `
        <div class="min-h-screen px-4 pt-20 pb-10 max-w-6xl mx-auto">
          <div class="flex flex-col md:flex-row gap-8 animate-pulse">
            <div class="w-full md:w-1/2 aspect-[3/4] rounded-2xl bg-zinc-200"></div>
            <div class="flex-1 flex flex-col gap-4 pt-2">
              <div class="h-3 bg-zinc-200 rounded w-1/4"></div>
              <div class="h-7 bg-zinc-200 rounded w-3/4"></div>
              <div class="h-7 bg-zinc-200 rounded w-1/2"></div>
              <div class="h-5 bg-zinc-200 rounded w-1/4 mt-2"></div>
              <div class="flex gap-2 mt-2">
                ${Array(4).fill(0).map(() => '<div class="h-9 w-14 bg-zinc-200 rounded-lg"></div>').join('')}
              </div>
              <div class="flex gap-3 mt-4">
                ${Array(3).fill(0).map(() => '<div class="h-8 w-8 rounded-full bg-zinc-200"></div>').join('')}
              </div>
              <div class="h-12 bg-zinc-200 rounded-full mt-4"></div>
              <div class="h-12 bg-zinc-200 rounded-full"></div>
              <div class="space-y-2 mt-4">
                <div class="h-3 bg-zinc-200 rounded w-full"></div>
                <div class="h-3 bg-zinc-200 rounded w-5/6"></div>
                <div class="h-3 bg-zinc-200 rounded w-4/6"></div>
              </div>
            </div>
          </div>
        </div>
      `;
      const { render } = await import('./pages/product.js');
      await render(pageContainer, slug);
    } else if (path === 'cart') {
      setPageMeta({ title: 'BEAR. — Your Bag', description: 'Review your selected garments and prepare for WhatsApp express checkout.' });
      const { render } = await import('./pages/cart.js');
      currentRouteCleanup = render(pageContainer) || null;
    } else if (path === 'checkout') {
      setPageMeta({ title: 'BEAR. — Checkout', description: 'Complete your delivery details and submit your order via our WhatsApp-assisted flow.' });
      const { render } = await import('./pages/checkout.js');
      await render(pageContainer);
    } else if (path === 'auth' || path === 'login' || path === 'signup') {
      setPageMeta({ title: 'BEAR. — Sign In or Create Account' });
      const { render } = await import('./pages/auth.js');
      render(pageContainer);
    } else if (path === 'account') {
      setPageMeta({ title: 'BEAR. — My Account', description: 'Manage your delivery addresses, past orders, and profile.' });
      const { render } = await import('./pages/account.js');
      await render(pageContainer);
    } else if (path === 'wishlist') {
      setPageMeta({ title: 'BEAR. — Wishlist', description: 'Your saved favorite athletic pieces and garments.' });
      const { render } = await import('./pages/wishlist.js');
      currentRouteCleanup = render(pageContainer) || null;
    } else if (path === 'faq') {
      setPageMeta({ title: 'BEAR. — Frequently Asked Questions' });
      showPageSkeleton();
      const { render } = await import('./pages/faq.js');
      render(pageContainer);
    } else if (path === 'product-reviews') {
      setPageMeta({ title: 'BEAR. — Customer Reviews', description: 'Read customer reviews across fit, comfort, and daily training.' });
      showPageSkeleton();
      const { render } = await import('./pages/productReviews.js');
      currentRouteCleanup = (await render(pageContainer)) || null;
    } else if (path === 'track-order') {
      setPageMeta({ title: 'BEAR. — Track Order & PIN Format Check', description: 'Look up your order status, courier tracking details, and validate your 6-digit PIN code.' });
      showPageSkeleton();
      const { render } = await import('./pages/trackOrder.js');
      render(pageContainer);
    } else if (path === 'returns' || path === 'swaps') {
      setPageMeta({ title: 'BEAR. — 7-Day Doorstep Swaps' });
      showPageSkeleton();
      const { render } = await import('./pages/returns.js');
      render(pageContainer);
    } else if (path === 'size-guide') {
      setPageMeta({ title: 'BEAR. — Ergonomic Size & Fit Guide' });
      showPageSkeleton();
      const { render } = await import('./pages/sizeGuide.js');
      render(pageContainer);
    } else if (path === 'shipping') {
      setPageMeta({ title: 'BEAR. — Shipping & Logistics Policy' });
      showPageSkeleton();
      const { render } = await import('./pages/shipping.js');
      render(pageContainer);
    } else if (path === 'manifesto') {
      setPageMeta({ title: 'BEAR. — The Discipline Manifesto' });
      showPageSkeleton();
      const { render } = await import('./pages/manifesto.js');
      render(pageContainer);
    } else if (path === 'textiles' || path === 'fabrics') {
      setPageMeta({ title: 'BEAR. — Technical Textiles & Fabric Lab' });
      showPageSkeleton();
      const { render } = await import('./pages/textiles.js');
      render(pageContainer);
    } else if (path === 'ethical-production') {
      setPageMeta({ title: 'BEAR. — Ethical Production Hub' });
      showPageSkeleton();
      const { render } = await import('./pages/ethicalProduction.js');
      render(pageContainer);
    } else if (path === 'athletes') {
      setPageMeta({ title: 'BEAR. — Athlete Club & Ambassador Roster' });
      showPageSkeleton();
      const { render } = await import('./pages/athletes.js');
      render(pageContainer);
    } else if (path === 'careers') {
      setPageMeta({ title: 'BEAR. — Careers at BEAR' });
      showPageSkeleton();
      const { render } = await import('./pages/careers.js');
      render(pageContainer);
    } else if (path === 'privacy') {
      setPageMeta({ title: 'BEAR. — Privacy Policy (DPDPA)' });
      showPageSkeleton();
      const { render } = await import('./pages/legal.js');
      render(pageContainer, 'privacy');
    } else if (path === 'terms') {
      setPageMeta({ title: 'BEAR. — Terms of Service' });
      showPageSkeleton();
      const { render } = await import('./pages/legal.js');
      render(pageContainer, 'terms');
    } else if (path === 'legal') {
      setPageMeta({ title: 'BEAR. — Trust & Legal Compliance' });
      showPageSkeleton();
      const { render } = await import('./pages/legal.js');
      render(pageContainer, 'privacy');
    } else if (path === 'contact') {
      setPageMeta({ title: 'BEAR. — Contact Us', description: 'Get in touch with the BEAR support team via WhatsApp, email, or our contact form.' });
      showPageSkeleton();
      const { render } = await import('./pages/contact.js');
      render(pageContainer);
    } else if (path === 'order-confirmation') {
      setPageMeta({ title: 'BEAR. — Order Confirmed' });
      const { render } = await import('./pages/orderConfirmation.js');
      render(pageContainer);
    } else {
      // 404 Not Found fallback
      setPageMeta({ title: 'BEAR. — Page Not Found' });
      pageContainer.innerHTML = `
        <div class="container" style="padding-top: calc(72px + var(--space-12)); padding-bottom: var(--space-16);">
          <div class="empty-state text-center py-20">
            <div class="empty-state__icon text-5xl mb-4">🔍</div>
            <h1 class="empty-state__title font-headline-lg uppercase font-bold text-primary">Page Not Found</h1>
            <p class="empty-state__desc font-body-md text-on-surface-variant mt-2">The page you are looking for does not exist or has been moved.</p>
            <a href="#" class="inline-block mt-6 px-6 py-3 rounded-full bg-primary text-on-primary font-bold text-sm uppercase">Back to Home</a>
          </div>
        </div>
      `;
    }

    // Trigger page-level animations on newly rendered elements
    requestAnimationFrame(() => {
      if (pageContainer) initPageAnimations(pageContainer);
    });
  } finally {
    completeLoading();
  }
}

/**
 * Application initialization
 */
function init() {
  // 1. Sync theme mode with document
  const initialMode = getMode();
  document.documentElement.setAttribute('data-mode', initialMode);

  // 2. Initialize Loading Bar & Floating Widgets
  initLoadingBar();
  mountScrollToTop();
  mountFloatingWhatsApp();

  // 3. Mount critical above-the-fold layout components
  if (announcementContainer) mountAnnouncement(announcementContainer);
  if (headerContainer) mountHeader(headerContainer);
  if (footerContainer) mountFooter(footerContainer);
  if (toastContainer) mountToast(toastContainer);

  // 3b. Defer non-critical overlays to idle time / user interaction to maximize First Contentful Paint
  let cartMounted = false;
  let searchMounted = false;

  async function ensureCartMounted() {
    if (cartMounted || !cartDrawerContainer) return;
    cartMounted = true;
    const { mount } = await import('./components/cartDrawer.js');
    mount(cartDrawerContainer);
  }

  async function ensureSearchMounted() {
    if (searchMounted || !searchOverlayContainer) return;
    searchMounted = true;
    const { mount } = await import('./components/searchOverlay.js');
    mount(searchOverlayContainer);
  }

  // Eagerly mount if user triggers search or cart before idle callback
  subscribe((state) => {
    if (state.cartOpen) ensureCartMounted();
    if (state.searchOpen) ensureSearchMounted();
  });

  const mountDeferredOverlays = () => {
    ensureCartMounted();
    ensureSearchMounted();
    if (cookieBannerContainer) {
      import('./components/cookieBanner.js').then((m) => m.mount(cookieBannerContainer));
    }
  };

  if ('requestIdleCallback' in window) {
    requestIdleCallback(mountDeferredOverlays, { timeout: 1500 });
  } else {
    setTimeout(mountDeferredOverlays, 300);
  }

  // 4. Listen for hash changes
  window.addEventListener('hashchange', () => router());

  // 5. Listen for mode changes to smoothly re-render active page & synchronize theme
  window.addEventListener('mode-change', (e) => {
    triggerModeCurtain();
    const mode = e.detail?.mode || getMode();
    document.documentElement.setAttribute('data-mode', mode);
    router({ preserveScroll: true });
  });

  // 5b. Revalidate product caches & active view when tab regains focus
  let lastFocusRevalidate = 0;
  const handleTabFocusRevalidate = () => {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastFocusRevalidate < 2500) return;
    lastFocusRevalidate = now;
    invalidateProductCaches();
    const rawHash = (window.location.hash || '').replace(/^#\/?/, '');
    const routePath = rawHash.split('?')[0];
    if (
      routePath === '' ||
      routePath === 'home' ||
      routePath === 'collection' ||
      routePath.startsWith('product/') ||
      routePath === 'cart'
    ) {
      router({ preserveScroll: true });
    }
  };
  window.addEventListener('focus', handleTabFocusRevalidate);
  document.addEventListener('visibilitychange', handleTabFocusRevalidate);

  // 6. Initial route execution & dismiss initial circle loader
  const dismissAppLoader = () => {
    const loader = document.getElementById('app-loader');
    if (!loader || loader.dataset.dismissed) return;
    loader.dataset.dismissed = '1';
    loader.style.opacity = '0';
    loader.style.pointerEvents = 'none';
    setTimeout(() => loader.remove(), 300);
  };
  setTimeout(dismissAppLoader, 2500);
  Promise.resolve(router()).finally(dismissAppLoader);

  // 7. Boot all animations
  initAnimations();

  // 7. Analytics — only if user consented
  function initAnalytics() {
    if (!hasConsent('analytics')) return;
    // Placeholder: swap with real analytics SDK (e.g. gtag, Plausible)
    // e.g. window.gtag?.('config', 'G-XXXXXXXX');
    console.debug('[BEAR] Analytics initialised (consent granted)');
  }
  initAnalytics();
  // Re-check when consent changes (user updates preferences)
  window.addEventListener('bear:consent', () => initAnalytics());
  // 8. Predictive Route Preloader (on pointer hover/touch start)
  const prefetchedRoutes = new Set();
  const prefetchRoute = (hash) => {
    if (!hash || prefetchedRoutes.has(hash)) return;
    prefetchedRoutes.add(hash);
    if (hash === 'collection') import('./pages/collection.js');
    else if (hash.startsWith('product/')) import('./pages/product.js');
    else if (hash === 'cart') import('./pages/cart.js');
    else if (hash === 'checkout') import('./pages/checkout.js');
    else if (hash === 'account') import('./pages/account.js');
    else if (hash === 'auth') import('./pages/auth.js');
    else if (hash === 'track-order') import('./pages/trackOrder.js');
    else if (hash === 'product-reviews') import('./pages/productReviews.js');
  };

  document.addEventListener('mouseover', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const hash = link.getAttribute('href').replace(/^#\/?/, '').split('?')[0];
    prefetchRoute(hash);
  }, { passive: true });

  document.addEventListener('touchstart', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const hash = link.getAttribute('href').replace(/^#\/?/, '').split('?')[0];
    prefetchRoute(hash);
  }, { passive: true });
}

// Start app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
