import './styles.css';
import { isAuthenticated, logout, renderAuthGate } from './auth.js';
import { getAdminMe } from './services/adminService.js';
import { renderDashboard } from './sections/dashboard.js';
import { renderOrders } from './sections/orders.js';
import { renderCancellations } from './sections/cancellations.js';
import { renderInventory } from './sections/inventory.js';
import { renderProducts } from './sections/products.js';
import { renderCategories } from './sections/categories.js';
import { renderReviews } from './sections/reviews.js';
import { renderShipping } from './sections/shipping.js';
import { renderCustomers } from './sections/customers.js';
import { renderDiscounts } from './sections/discounts.js';
import { renderPromotions } from './sections/promotions.js';
import { renderHomepageHero } from './sections/homepageHero.js';
import { renderNotifications } from './sections/notifications.js';
import { renderStaff } from './sections/staff.js';
import { renderSettings } from './sections/settings.js';
import { renderFulfillment } from './sections/fulfillment.js';
import { getIcon } from './utils/icons.js';

const app = document.getElementById('app');

const SECTIONS = {
  dashboard:     { label: 'Dashboard',          icon: 'dashboard',     render: renderDashboard, role: 'admin' },
  products:      { label: 'Products',           icon: 'products',      render: renderProducts, role: 'admin' },
  categories:    { label: 'Categories',         icon: 'categories',    render: renderCategories, role: 'admin' },
  inventory:     { label: 'Inventory',          icon: 'inventory',     render: renderInventory, role: 'admin' },
  reviews:       { label: 'Reviews',            icon: 'reviews',       render: renderReviews, role: 'admin' },
  orders:        { label: 'All Orders',         icon: 'orders',        render: renderOrders, role: 'admin' },
  fulfillment:   { label: 'Fulfilment',         icon: 'fulfillment',   render: renderFulfillment, role: 'admin' },
  shipping:      { label: 'Shipping',           icon: 'shipping',      render: renderShipping, role: 'admin' },
  cancellations: { label: 'Cancellations',      icon: 'cancellations', render: renderCancellations, role: 'admin' },
  notifications: { label: 'Notifications',      icon: 'notifications', render: renderNotifications, role: 'admin' },
  customers:     { label: 'Customers',          icon: 'customers',     render: renderCustomers, role: 'admin' },
  discounts:     { label: 'Coupons',            icon: 'discounts',     render: renderDiscounts, role: 'admin' },
  promotions:    { label: 'Promotions',         icon: 'promotions',    render: renderPromotions, role: 'admin' },
  'homepage-hero': { label: 'Homepage Hero',    icon: 'promotions',    render: renderHomepageHero, role: 'admin' },
  settings:      { label: 'Store Settings',     icon: 'settings',      render: renderSettings, role: 'super_admin' },
  staff:         { label: 'Staff & Audit Logs', icon: 'staff',         render: renderStaff, role: 'super_admin' },
};

let currentSection = 'dashboard';
let currentAdmin = null;
let clockInterval = null;

export function navigateAdmin(section, opts = {}) {
  if (!SECTIONS[section]) return;
  if (!currentAdmin?.isSuperAdmin && (section === 'staff' || section === 'settings')) {
    section = 'dashboard';
  }
  if (opts && Object.keys(opts).length > 0) {
    window.__adminNavState = { section, ...opts };
  }
  currentSection = section;
  window.location.hash = `#${section}`;
  updateActiveLink();
  updateHeaderTitle();
  closeMobileDrawer();
  loadActiveSection();
}
window.__navigateAdmin = navigateAdmin;

async function init() {
  const authed = await isAuthenticated();
  if (!authed) {
    if (clockInterval) clearInterval(clockInterval);
    renderAuthGate(app, () => init());
    return;
  }

  currentAdmin = await getAdminMe();
  if (!currentAdmin) {
    await logout();
    renderAuthGate(app, () => init());
    return;
  }

  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  const isSuperAdmin = currentAdmin.isSuperAdmin;
  if (!isSuperAdmin && (hash === 'staff' || hash === 'settings')) {
    currentSection = 'dashboard';
    window.location.hash = '#dashboard';
  } else {
    currentSection = SECTIONS[hash] ? hash : 'dashboard';
  }

  renderShell();
}

function closeMobileDrawer() {
  document.getElementById('admin-sidebar')?.classList.remove('open');
  document.getElementById('admin-sidebar-backdrop')?.classList.remove('open');
}

function updateHeaderTitle() {
  const titleEl = document.getElementById('admin-header-title');
  const iconEl = document.getElementById('admin-header-icon');
  if (titleEl) titleEl.textContent = SECTIONS[currentSection]?.label || 'Dashboard';
  if (iconEl) iconEl.innerHTML = getIcon(SECTIONS[currentSection]?.icon || 'dashboard');
}

function renderShell() {
  app.innerHTML = `
    <div class="admin-shell">
      <div id="admin-sidebar-backdrop" class="admin-sidebar-backdrop"></div>

      <!-- Left Sidebar (220px desktop, drawer on mobile) -->
      <aside id="admin-sidebar" class="admin-sidebar">
        <div style="overflow-y:auto;padding:16px 12px;">
          <div style="padding:0 8px 14px 8px;border-bottom:1px solid var(--border-subtle);margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;">
            <div>
              <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;letter-spacing:-0.02em;color:var(--text-main);">
                BEAR<span style="color:var(--text-secondary);">.</span>
              </p>
              <p style="font-size:11px;color:var(--text-secondary);">Admin</p>
            </div>
            <button id="admin-mobile-close-btn" class="admin-mobile-menu-btn" aria-label="Close menu">
              ${getIcon('close')}
            </button>
          </div>

          <nav style="display:flex;flex-direction:column;gap:14px;" aria-label="Admin Navigation">
            <div>
              ${renderNavLink('dashboard')}
            </div>

            <div>
              <p style="font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-secondary);padding:0 10px 4px 10px;">
                Catalogue
              </p>
              ${renderNavLink('products')}
              ${renderNavLink('categories')}
              ${renderNavLink('inventory')}
              ${renderNavLink('reviews')}
            </div>

            <div>
              <p style="font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-secondary);padding:0 10px 4px 10px;">
                Orders
              </p>
              ${renderNavLink('orders')}
              ${renderNavLink('fulfillment')}
              ${renderNavLink('shipping')}
              ${renderNavLink('cancellations')}
            </div>

            <div>
              ${renderNavLink('notifications')}
              ${renderNavLink('customers')}
            </div>

            <div>
              <p style="font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-secondary);padding:0 10px 4px 10px;">
                Marketing
              </p>
              ${renderNavLink('discounts')}
              ${renderNavLink('promotions')}
              ${renderNavLink('homepage-hero')}
            </div>

            ${currentAdmin.isSuperAdmin ? `
              <div>
                <p style="font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-secondary);padding:0 10px 4px 10px;">
                  Settings
                </p>
                ${renderNavLink('settings')}
                ${renderNavLink('staff')}
              </div>
            ` : ''}
          </nav>
        </div>

        <div style="padding:12px;border-top:1px solid var(--border-subtle);background:#FAFAFA;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:6px;">
            <div style="overflow:hidden;">
              <p style="font-size:12.5px;font-weight:600;color:var(--text-main);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${currentAdmin.fullName || 'Store Staff'}
              </p>
              <p style="font-size:11px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${currentAdmin.email}
              </p>
            </div>
            ${currentAdmin.isSuperAdmin
              ? '<span class="badge badge-amber" style="font-size:10px;">Super Admin</span>'
              : '<span class="badge badge-blue" style="font-size:10px;">Admin</span>'}
          </div>

          <div style="display:flex;gap:6px;">
            <a href="/" target="_blank" rel="noopener" class="admin-btn" style="flex:1;padding:6px 10px;font-size:12px;">
              <span>Storefront</span>
            </a>
            <button id="admin-logout-btn" class="admin-btn danger" style="padding:6px 10px;font-size:12px;" title="Sign out">
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <!-- Main Workspace -->
      <div style="flex:1;display:flex;flex-direction:column;overflow:hidden;min-width:0;">
        <header style="height:56px;background:var(--bg-surface);border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;padding:0 20px;flex-shrink:0;">
          <div style="display:flex;align-items:center;gap:10px;">
            <button id="admin-mobile-menu-btn" class="admin-mobile-menu-btn" aria-label="Open navigation">
              <span class="material-symbols-outlined">menu</span>
            </button>
            <span id="admin-header-icon" style="display:flex;align-items:center;color:var(--text-secondary);">${getIcon(SECTIONS[currentSection]?.icon || 'dashboard')}</span>
            <span id="admin-header-title" style="font-family:'Space Grotesk',sans-serif;font-size:15px;font-weight:700;color:var(--text-main);">
              ${SECTIONS[currentSection]?.label || 'Dashboard'}
            </span>
          </div>

          <div style="display:flex;align-items:center;gap:12px;">
            <div id="live-clock" style="font-size:12px;color:var(--text-secondary);font-variant-numeric:tabular-nums;">
              --:--:-- IST
            </div>
          </div>
        </header>

        <main id="section-mount" style="flex:1;overflow-y:auto;padding:24px;background:var(--bg-page);"></main>
      </div>
    </div>
  `;

  app.querySelectorAll('.sidebar-link').forEach(link => {
    link.addEventListener('click', () => {
      const target = link.dataset.section;
      if (target && SECTIONS[target]) {
        navigateAdmin(target);
      }
    });
  });

  app.querySelector('#admin-mobile-menu-btn')?.addEventListener('click', () => {
    document.getElementById('admin-sidebar')?.classList.add('open');
    document.getElementById('admin-sidebar-backdrop')?.classList.add('open');
  });
  app.querySelector('#admin-mobile-close-btn')?.addEventListener('click', closeMobileDrawer);
  app.querySelector('#admin-sidebar-backdrop')?.addEventListener('click', closeMobileDrawer);

  app.querySelector('#admin-logout-btn')?.addEventListener('click', async () => {
    if (confirm('Sign out of BEAR Admin Console?')) {
      await logout();
      init();
    }
  });

  startLiveClock();
  loadActiveSection();
}
window.__navigateAdmin = navigateAdmin;

function renderNavLink(key) {
  const item = SECTIONS[key];
  const isActive = key === currentSection;
  return `
    <button class="sidebar-link ${isActive ? 'active' : ''}" data-section="${key}" aria-current="${isActive ? 'page' : 'false'}">
      <span style="display:flex;align-items:center;">${getIcon(item.icon)}</span>
      <span>${item.label}</span>
    </button>
  `;
}

function updateActiveLink() {
  app.querySelectorAll('.sidebar-link').forEach(btn => {
    const active = btn.dataset.section === currentSection;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
}

function loadActiveSection() {
  const mount = document.getElementById('section-mount');
  if (!mount) return;

  const item = SECTIONS[currentSection];
  if (item && typeof item.render === 'function') {
    item.render(mount);
  }
}

function startLiveClock() {
  if (clockInterval) clearInterval(clockInterval);
  const clockEl = document.getElementById('live-clock');
  function tick() {
    if (!clockEl) return;
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString('en-IN', { hour12: false }) + ' IST';
  }
  tick();
  clockInterval = setInterval(tick, 1000);
}

window.addEventListener('hashchange', () => {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (SECTIONS[hash] && hash !== currentSection) {
    if (!currentAdmin?.isSuperAdmin && (hash === 'staff' || hash === 'settings')) {
      window.location.hash = '#dashboard';
      return;
    }
    currentSection = hash;
    updateActiveLink();
    updateHeaderTitle();
    closeMobileDrawer();
    loadActiveSection();
  }
});

init();
