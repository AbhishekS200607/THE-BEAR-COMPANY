import * as XLSX from 'xlsx';
import {
  getInventory,
  getProducts,
  updateInventory,
  bulkImportInventory,
  updateProductSellingMode,
  bulkUpdateSellingMode,
} from '../services/adminService.js';
import { stockChip, modeBadge, spinner, showToast, openModal } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

const TABS = [
  { id: 'all', label: 'All Inventory' },
  { id: 'in_stock', label: 'In Stock' },
  { id: 'stockout', label: 'Stockout' },
  { id: 'coming_soon', label: 'Coming Soon' },
  { id: 'preorder', label: 'Preorder' },
];

const MODE_LABELS = {
  regular: 'Regular Sale',
  stockout: 'Stockout',
  coming_soon: 'Coming Soon',
  preorder: 'Preorder',
};

function sellingStatusBadge(effectiveStatus) {
  if (effectiveStatus === 'in_stock') return '<span class="badge badge-green">In Stock</span>';
  if (effectiveStatus === 'preorder') return '<span class="badge badge-amber">Preorder</span>';
  if (effectiveStatus === 'coming_soon') return '<span class="badge badge-blue">Coming Soon</span>';
  return '<span class="badge badge-red">Stockout</span>';
}

function openPreorderVariantModal(productsToMove, { onConfirm, onCancel }) {
  const { overlay, close } = openModal(`
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
      <div>
        <h3 style="font-size:17px;font-weight:700;color:var(--text-main);">Select Preorder Variants</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Choose which colour &amp; size variants can be preordered. Physical stock and reservations are preserved.</p>
      </div>
      <button type="button" id="po-modal-close" class="admin-btn" style="padding:4px 10px;">✕</button>
    </div>
    <div id="po-modal-error" style="display:none;padding:10px 12px;margin-bottom:12px;border-radius:8px;background:var(--error-bg);color:var(--error-text);font-size:12.5px;font-weight:600;"></div>
    <div style="max-height:55vh;overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding-right:4px;">
      ${productsToMove.map((p) => {
        const variants = p.variants || [];
        return `
          <div class="card" style="padding:12px;" data-po-product="${p.id}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div>
                <p style="font-size:13.5px;font-weight:700;color:var(--text-main);">${p.name}</p>
                <p style="font-size:11.5px;color:var(--text-secondary);">${variants.length} variant${variants.length === 1 ? '' : 's'} · ${p.totalAvailable ?? 0} physical units</p>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="admin-btn po-select-all" data-pid="${p.id}" style="padding:3px 8px;font-size:11.5px;">Select all</button>
                <button type="button" class="admin-btn po-clear-all" data-pid="${p.id}" style="padding:3px 8px;font-size:11.5px;">Clear</button>
              </div>
            </div>
            <div class="table-scroll" style="border:1px solid var(--border-subtle);border-radius:6px;">
              <table>
                <thead>
                  <tr>
                    <th style="width:36px;">Allow</th>
                    <th>Colour</th>
                    <th>Size</th>
                    <th>SKU</th>
                    <th>Physical</th>
                    <th>Preorder Limit</th>
                  </tr>
                </thead>
                <tbody>
                  ${variants.map((v) => `
                    <tr>
                      <td>
                        <input type="checkbox" class="po-var-cb" data-pid="${p.id}" data-vid="${v.variantId}" ${v.preorderEnabled !== false ? 'checked' : ''} style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" />
                      </td>
                      <td>${v.colour}</td>
                      <td style="font-weight:700;">${v.size}</td>
                      <td style="font-family:monospace;font-size:11.5px;color:var(--text-secondary);">${v.sku}</td>
                      <td>${v.quantityAvailable ?? 0}</td>
                      <td>
                        <input type="number" min="0" class="admin-input po-var-lim" data-vid="${v.variantId}" value="${v.preorderLimit ?? ''}" placeholder="Unlimited" style="width:92px;padding:4px 6px;font-size:12px;" />
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }).join('')}
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">
      <button type="button" id="po-modal-cancel" class="admin-btn">Cancel</button>
      <button type="button" id="po-modal-confirm" class="admin-btn primary">Confirm Move to Preorder</button>
    </div>
  `);

  const cancel = () => {
    close();
    if (onCancel) onCancel();
  };

  overlay.querySelector('#po-modal-close')?.addEventListener('click', cancel);
  overlay.querySelector('#po-modal-cancel')?.addEventListener('click', cancel);

  overlay.querySelectorAll('.po-select-all').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay.querySelectorAll(`.po-var-cb[data-pid="${btn.dataset.pid}"]`).forEach((cb) => { cb.checked = true; });
    });
  });
  overlay.querySelectorAll('.po-clear-all').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlay.querySelectorAll(`.po-var-cb[data-pid="${btn.dataset.pid}"]`).forEach((cb) => { cb.checked = false; });
    });
  });

  overlay.querySelector('#po-modal-confirm')?.addEventListener('click', async () => {
    const errEl = overlay.querySelector('#po-modal-error');
    const variantSettingsByProduct = {};
    for (const p of productsToMove) {
      const cbs = Array.from(overlay.querySelectorAll(`.po-var-cb[data-pid="${p.id}"]`));
      const settings = cbs.map((cb) => {
        const vid = cb.dataset.vid;
        const rawLim = overlay.querySelector(`.po-var-lim[data-vid="${vid}"]`)?.value?.trim();
        return {
          variantId: vid,
          preorderEnabled: cb.checked,
          preorderLimit: rawLim === '' || rawLim === undefined ? null : parseInt(rawLim, 10),
        };
      });
      if (!settings.some((s) => s.preorderEnabled)) {
        if (errEl) {
          errEl.textContent = `Select at least one variant for "${p.name}" before moving to Preorder.`;
          errEl.style.display = 'block';
        }
        return;
      }
      variantSettingsByProduct[p.id] = settings;
    }

    const confirmBtn = overlay.querySelector('#po-modal-confirm');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Saving…';
    }
    try {
      await onConfirm(variantSettingsByProduct);
      close();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'Could not save preorder variants.';
        errEl.style.display = 'block';
      }
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Confirm Move to Preorder';
      }
    }
  });
}

function openBulkStockModal(targetProducts, qtyMap, onDone) {
  const rows = [];
  for (const p of targetProducts) {
    for (const v of (p.variants || [])) {
      const live = qtyMap[v.variantId] || {};
      rows.push({
        productName: p.name,
        variantId: v.variantId,
        colour: v.colour,
        size: v.size,
        sku: v.sku,
        qty: live.qty ?? v.quantityAvailable ?? 0,
        reserved: live.reserved ?? v.quantityReserved ?? 0,
        threshold: live.threshold ?? v.lowStockThreshold ?? 5,
      });
    }
  }

  if (rows.length === 0) {
    showToast('No variants found on selected products.', 'error');
    return;
  }

  const { overlay, panel, close } = openModal(`
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
      <div>
        <h3 style="font-size:17px;font-weight:700;color:var(--text-main);">Bulk Edit &amp; Add Stock</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Update stock across ${rows.length} variant${rows.length === 1 ? '' : 's'} (${targetProducts.length} product${targetProducts.length === 1 ? '' : 's'}).</p>
      </div>
      <button type="button" id="bs-close" class="admin-btn" style="padding:4px 10px;">✕</button>
    </div>

    <!-- Quick Fill Controls -->
    <div class="card" style="padding:10px 12px;margin-bottom:12px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:#FAFAFA;">
      <div style="display:flex;align-items:center;gap:6px;">
        <input id="bs-add-val" type="number" class="admin-input" placeholder="+10" style="width:76px;padding:5px 8px;font-size:12.5px;" />
        <button type="button" id="bs-add-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;">+ Add to All</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <input id="bs-set-val" type="number" min="0" class="admin-input" placeholder="25" style="width:76px;padding:5px 8px;font-size:12.5px;" />
        <button type="button" id="bs-set-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;">Set All To</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <input id="bs-thresh-val" type="number" min="0" class="admin-input" placeholder="5" style="width:70px;padding:5px 8px;font-size:12.5px;" />
        <button type="button" id="bs-thresh-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;">Set Threshold</button>
      </div>
    </div>

    <div id="bs-error" style="display:none;padding:10px 12px;margin-bottom:10px;border-radius:8px;background:var(--error-bg);color:var(--error-text);font-size:12.5px;font-weight:600;"></div>

    <div class="table-scroll" style="max-height:50vh;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:8px;">
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Colour</th>
            <th>Size</th>
            <th>Reserved</th>
            <th>New Stock</th>
            <th>Threshold</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r) => `
            <tr data-bs-row="${r.variantId}">
              <td style="font-weight:600;font-size:12.5px;">${r.productName}</td>
              <td style="font-size:12.5px;">${r.colour}</td>
              <td style="font-weight:700;">${r.size}</td>
              <td style="color:var(--text-secondary);">${r.reserved}</td>
              <td>
                <input type="number" min="${r.reserved}" max="99999" class="admin-input bs-qty-inp" data-vid="${r.variantId}" data-orig="${r.qty}" data-reserved="${r.reserved}" value="${r.qty}" style="width:88px;padding:4px 6px;font-size:12.5px;font-weight:700;" />
              </td>
              <td>
                <input type="number" min="0" max="9999" class="admin-input bs-thresh-inp" data-vid="${r.variantId}" value="${r.threshold}" style="width:76px;padding:4px 6px;font-size:12.5px;" />
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
      <button type="button" id="bs-cancel" class="admin-btn">Cancel</button>
      <button type="button" id="bs-save" class="admin-btn primary">Save All Stock Changes</button>
    </div>
  `);
  panel.style.maxWidth = '780px';

  overlay.querySelector('#bs-close')?.addEventListener('click', close);
  overlay.querySelector('#bs-cancel')?.addEventListener('click', close);

  overlay.querySelector('#bs-add-btn')?.addEventListener('click', () => {
    const delta = parseInt(overlay.querySelector('#bs-add-val')?.value || '', 10);
    if (isNaN(delta)) return;
    overlay.querySelectorAll('.bs-qty-inp').forEach((inp) => {
      const cur = parseInt(inp.value || '0', 10) || 0;
      const min = parseInt(inp.dataset.reserved || '0', 10) || 0;
      inp.value = Math.max(min, cur + delta);
    });
  });

  overlay.querySelector('#bs-set-btn')?.addEventListener('click', () => {
    const val = parseInt(overlay.querySelector('#bs-set-val')?.value || '', 10);
    if (isNaN(val) || val < 0) return;
    overlay.querySelectorAll('.bs-qty-inp').forEach((inp) => {
      const min = parseInt(inp.dataset.reserved || '0', 10) || 0;
      inp.value = Math.max(min, val);
    });
  });

  overlay.querySelector('#bs-thresh-btn')?.addEventListener('click', () => {
    const val = parseInt(overlay.querySelector('#bs-thresh-val')?.value || '', 10);
    if (isNaN(val) || val < 0) return;
    overlay.querySelectorAll('.bs-thresh-inp').forEach((inp) => {
      inp.value = val;
    });
  });

  overlay.querySelector('#bs-save')?.addEventListener('click', async () => {
    const errEl = overlay.querySelector('#bs-error');
    const items = [];
    for (const inp of overlay.querySelectorAll('.bs-qty-inp')) {
      const vid = inp.dataset.vid;
      const reserved = parseInt(inp.dataset.reserved || '0', 10) || 0;
      const qty = parseInt(inp.value, 10);
      const threshInp = overlay.querySelector(`.bs-thresh-inp[data-vid="${vid}"]`);
      const thresh = parseInt(threshInp?.value ?? '5', 10);
      if (isNaN(qty) || qty < reserved) {
        if (errEl) {
          errEl.textContent = `Stock cannot be below reserved (${reserved}) for variant ${vid}.`;
          errEl.style.display = 'block';
        }
        return;
      }
      items.push({
        variantId: vid,
        quantityAvailable: qty,
        lowStockThreshold: isNaN(thresh) || thresh < 0 ? 5 : thresh,
      });
    }

    const saveBtn = overlay.querySelector('#bs-save');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
    try {
      await bulkImportInventory(items);
      showToast(`Updated stock for ${items.length} variant(s).`);
      close();
      if (onDone) onDone();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'Could not update bulk stock.';
        errEl.style.display = 'block';
      }
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save All Stock Changes'; }
    }
  });
}

export async function renderInventory(container, initialTab = 'all') {
  container.innerHTML = spinner();

  const [prodRes, invRes] = await Promise.all([
    getProducts(true),
    getInventory(),
  ]);

  if (prodRes._error || invRes._error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <span style="font-size:32px;color:var(--error-text);margin-bottom:12px;display:inline-block;">${getIcon('inventory')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load this list.</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${prodRes._error || invRes._error}</p>
        <button id="inv-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#inv-retry-btn')?.addEventListener('click', () => renderInventory(container, initialTab));
    return;
  }

  const allPublishedProducts = (prodRes.products || []).filter((p) => p.isPublished);
  const inventory = invRes.inventory || [];

  let activeTab = initialTab;
  let searchQuery = '';
  let brandFilter = 'all';
  const expandedIds = new Set();
  const selectedIds = new Set();
  let moveBanner = null; // { text, targetTab }

  const qtyMap = {};
  for (const v of inventory) {
    qtyMap[v.variantId] = { qty: v.quantityAvailable, threshold: v.lowStockThreshold, reserved: v.quantityReserved };
  }

  function getTabCount(tabId) {
    if (tabId === 'all') return allPublishedProducts.length;
    return allPublishedProducts.filter((p) => p.effectiveStatus === tabId).length;
  }

  function getDisplayedProducts() {
    return allPublishedProducts.filter((p) => {
      if (activeTab !== 'all' && p.effectiveStatus !== activeTab) return false;
      if (brandFilter !== 'all' && p.mode !== brandFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = (p.name || '').toLowerCase().includes(q);
        const matchSku = (p.variants || []).some((v) => (v.sku || '').toLowerCase().includes(q));
        if (!matchName && !matchSku) return false;
      }
      return true;
    });
  }

  function renderView() {
    const displayed = getDisplayedProducts();
    const allVisibleSelected = displayed.length > 0 && displayed.every((p) => selectedIds.has(p.id));

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Inventory</h1>
          <p class="section-subtitle">${allPublishedProducts.length} active listings · ${inventory.length} SKU variants · Draft &amp; Archived remain in Products</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <button id="inv-export-btn" class="admin-btn">${getIcon('download')} <span>Export Excel</span></button>
          <button id="inv-template-btn" class="admin-btn">${getIcon('fileText')} <span>Template</span></button>
          <button id="inv-import-btn" class="admin-btn primary">${getIcon('cloudUpload')} <span>Import Excel</span></button>
        </div>
      </div>

      ${moveBanner ? `
        <div class="card" style="padding:12px 16px;margin-bottom:14px;background:var(--success-bg);border-color:#BBF7D0;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <span style="font-size:13px;font-weight:600;color:var(--success-text);">${moveBanner.text}</span>
          ${moveBanner.targetTab ? `
            <button type="button" id="inv-jump-tab-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;" data-tab="${moveBanner.targetTab}">
              Go to ${TABS.find((t) => t.id === moveBanner.targetTab)?.label || moveBanner.targetTab} →
            </button>
          ` : ''}
        </div>
      ` : ''}

      <!-- 5 Inventory Tabs -->
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px;">
        ${TABS.map((t) => {
          const isActive = t.id === activeTab;
          const cnt = getTabCount(t.id);
          return `
            <button type="button" class="admin-btn inv-tab-btn ${isActive ? 'primary' : ''}" data-tab="${t.id}" style="padding:7px 12px;font-size:13px;">
              <span>${t.label}</span>
              <span style="background:${isActive ? 'rgba(255,255,255,0.2)' : '#F4F4F5'};color:${isActive ? '#fff' : 'var(--text-secondary)'};padding:1px 7px;border-radius:9999px;font-size:11.5px;">${cnt}</span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Search & Brand Filters -->
      <div class="card" style="padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
        <div style="position:relative;flex:1;min-width:220px;max-width:360px;">
          <span style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-secondary);display:flex;align-items:center;pointer-events:none;">
            ${getIcon('search')}
          </span>
          <input id="inv-search-input" class="admin-input" type="text" placeholder="Search by product name or SKU..." value="${searchQuery}" style="padding-left:34px;" />
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select id="inv-brand-filter" class="admin-select" style="width:auto;">
            <option value="all" ${brandFilter === 'all' ? 'selected' : ''}>All Brands</option>
            <option value="bear" ${brandFilter === 'bear' ? 'selected' : ''}>BEAR</option>
            <option value="sow" ${brandFilter === 'sow' ? 'selected' : ''}>SOW</option>
          </select>
          ${(searchQuery || brandFilter !== 'all') ? `
            <button type="button" id="inv-clear-filters-btn" class="admin-btn">Clear filters</button>
          ` : ''}
        </div>
      </div>

      <!-- Bulk Move Bar -->
      ${selectedIds.size > 0 ? `
        <div class="card" style="border-color:var(--text-main);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:13px;font-weight:700;color:var(--text-main);">${selectedIds.size} product${selectedIds.size === 1 ? '' : 's'} selected</span>
            <button type="button" id="inv-deselect-btn" class="admin-btn" style="padding:4px 10px;font-size:12px;">Deselect</button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" id="inv-bulk-stock-btn" class="admin-btn" style="padding:7px 12px;font-size:12.5px;">Bulk Edit / Add Stock</button>
            <select id="inv-bulk-target" class="admin-select" style="width:auto;">
              <option value="">Move selected to…</option>
              <option value="stockout">Stockout</option>
              <option value="coming_soon">Coming Soon</option>
              <option value="preorder">Preorder</option>
              <option value="regular">Regular Sale</option>
            </select>
            <button type="button" id="inv-bulk-move-btn" class="admin-btn primary" style="padding:7px 12px;font-size:12.5px;">Move selected</button>
          </div>
        </div>
      ` : ''}

      <!-- Product Inventory Table -->
      <div class="card table-scroll">
        <table>
          <thead>
            <tr>
              <th style="width:36px;"><input type="checkbox" id="inv-select-all" ${allVisibleSelected ? 'checked' : ''} style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" /></th>
              <th style="width:36px;"></th>
              <th>Product</th>
              <th>Brand</th>
              <th>Variants</th>
              <th>Available</th>
              <th>Reserved</th>
              <th>Selling Status</th>
              <th>Move to</th>
            </tr>
          </thead>
          <tbody>
            ${displayed.length === 0 ? `
              <tr>
                <td colspan="9" style="text-align:center;color:var(--text-secondary);padding:40px 16px;">
                  <p style="font-size:14px;color:var(--text-main);font-weight:500;margin-bottom:8px;">No results match these filters.</p>
                  ${(searchQuery || brandFilter !== 'all' || activeTab !== 'all') ? `
                    <button type="button" id="inv-empty-clear-btn" class="admin-btn">Clear filters</button>
                  ` : ''}
                </td>
              </tr>
            ` : displayed.map((p) => {
              const isExpanded = expandedIds.has(p.id);
              const isChecked = selectedIds.has(p.id);
              const variants = p.variants || [];
              return `
                <tr data-product-row="${p.id}" style="${isChecked ? 'background:var(--nav-active-bg);' : ''}">
                  <td><input type="checkbox" class="inv-prod-cb" data-id="${p.id}" ${isChecked ? 'checked' : ''} style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" /></td>
                  <td>
                    <button type="button" class="admin-btn inv-expand-btn" data-id="${p.id}" style="padding:3px 7px;font-size:12px;" aria-expanded="${isExpanded ? 'true' : 'false'}" title="Show variants">
                      ${isExpanded ? '▾' : '▸'}
                    </button>
                  </td>
                  <td>
                    <div style="display:flex;align-items:center;gap:10px;">
                      ${p.primaryImage ? `<img src="${p.primaryImage}" alt="${p.name}" style="width:36px;height:44px;object-fit:cover;border-radius:6px;border:1px solid var(--border-subtle);" />` : ''}
                      <div>
                        <p style="font-weight:600;color:var(--text-main);">${p.name}</p>
                        <p style="font-size:12px;color:var(--text-secondary);">${p.category || 'General'}</p>
                      </div>
                    </div>
                  </td>
                  <td>${modeBadge(p.mode)}</td>
                  <td>${variants.length}</td>
                  <td style="font-weight:600;">${p.totalAvailable ?? 0}</td>
                  <td style="color:var(--text-secondary);">${p.totalReserved ?? 0}</td>
                  <td>${sellingStatusBadge(p.effectiveStatus)}</td>
                  <td>
                    <select class="admin-select inv-row-move" data-id="${p.id}" data-name="${p.name.replace(/"/g, '&quot;')}" style="width:auto;min-width:140px;padding:5px 8px;font-size:12.5px;">
                      <option value="">Move to…</option>
                      <option value="stockout" ${p.sellingMode === 'stockout' ? 'disabled' : ''}>Stockout</option>
                      <option value="coming_soon" ${p.sellingMode === 'coming_soon' ? 'disabled' : ''}>Coming Soon</option>
                      <option value="preorder" ${p.sellingMode === 'preorder' ? 'disabled' : ''}>Preorder</option>
                      <option value="regular" ${p.sellingMode === 'regular' ? 'disabled' : ''}>Regular Sale</option>
                    </select>
                  </td>
                </tr>
                ${isExpanded ? `
                  <tr class="inv-variant-drawer" data-parent="${p.id}">
                    <td colspan="9" style="background:#FAFAFA;padding:12px 16px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Variants (${variants.length})</span>
                        <button type="button" class="admin-btn inv-prod-bulk-stock" data-pid="${p.id}" style="padding:4px 10px;font-size:12px;">Bulk Edit / Add Stock</button>
                      </div>
                      <div class="table-scroll" style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:8px;">
                        <table>
                          <thead>
                            <tr>
                              <th>Colour</th>
                              <th>Size</th>
                              <th>SKU</th>
                              <th>Available</th>
                              <th>Reserved</th>
                              <th>Threshold</th>
                              <th>Stock Health</th>
                              ${p.sellingMode === 'preorder' ? '<th>Preorder Slots</th>' : ''}
                              <th>Quick Adjust</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${variants.map((v) => `
                              <tr data-variant="${v.variantId}">
                                <td>${v.colour}</td>
                                <td style="font-weight:700;">${v.size}</td>
                                <td style="font-family:monospace;font-size:12px;color:var(--text-secondary);">${v.sku}</td>
                                <td class="qty-cell" style="font-weight:700;color:${v.quantityAvailable === 0 ? 'var(--error-text)' : v.quantityAvailable <= v.lowStockThreshold ? 'var(--pending-text)' : 'var(--text-main)'};">${v.quantityAvailable}</td>
                                <td style="color:var(--text-secondary);">${v.quantityReserved}</td>
                                <td style="color:var(--text-secondary);">${v.lowStockThreshold}</td>
                                <td class="chip-cell">${stockChip(v.quantityAvailable - v.quantityReserved, v.lowStockThreshold)}</td>
                                ${p.sellingMode === 'preorder' ? `
                                  <td style="font-size:12px;">
                                    ${v.preorderEnabled === false ? '<span class="badge badge-zinc">Disabled</span>' : `${v.preorderReserved || 0} / ${v.preorderLimit ?? '∞'}`}
                                  </td>
                                ` : ''}
                                <td>
                                  <div style="display:flex;gap:4px;">
                                    <button type="button" class="admin-btn inv-dec" data-id="${v.variantId}" style="padding:3px 8px;">−</button>
                                    <button type="button" class="admin-btn inv-set" data-id="${v.variantId}" data-qty="${v.quantityAvailable}" data-threshold="${v.lowStockThreshold}" data-reserved="${v.quantityReserved}" style="padding:3px 8px;font-size:12px;">Edit</button>
                                    <button type="button" class="admin-btn inv-inc" data-id="${v.variantId}" style="padding:3px 8px;">+</button>
                                  </div>
                                </td>
                              </tr>
                            `).join('')}
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                ` : ''}
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    // Bind Tab & Filter Events
    container.querySelectorAll('.inv-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        moveBanner = null;
        renderView();
      });
    });

    container.querySelector('#inv-jump-tab-btn')?.addEventListener('click', (e) => {
      activeTab = e.currentTarget.dataset.tab;
      moveBanner = null;
      renderView();
    });

    const searchInput = container.querySelector('#inv-search-input');
    searchInput?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderView();
      const next = container.querySelector('#inv-search-input');
      if (next) {
        next.focus();
        next.setSelectionRange(next.value.length, next.value.length);
      }
    });

    container.querySelector('#inv-brand-filter')?.addEventListener('change', (e) => {
      brandFilter = e.target.value;
      renderView();
    });

    container.querySelector('#inv-clear-filters-btn')?.addEventListener('click', () => {
      searchQuery = '';
      brandFilter = 'all';
      renderView();
    });

    container.querySelector('#inv-empty-clear-btn')?.addEventListener('click', () => {
      searchQuery = '';
      brandFilter = 'all';
      activeTab = 'all';
      renderView();
    });

    // Expand / Collapse
    container.querySelectorAll('.inv-expand-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.id;
        if (expandedIds.has(pid)) expandedIds.delete(pid);
        else expandedIds.add(pid);
        renderView();
      });
    });

    // Selection Checkboxes
    container.querySelector('#inv-select-all')?.addEventListener('change', (e) => {
      displayed.forEach((p) => {
        if (e.target.checked) selectedIds.add(p.id);
        else selectedIds.delete(p.id);
      });
      renderView();
    });

    container.querySelectorAll('.inv-prod-cb').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        if (e.target.checked) selectedIds.add(cb.dataset.id);
        else selectedIds.delete(cb.dataset.id);
        renderView();
      });
    });

    container.querySelector('#inv-deselect-btn')?.addEventListener('click', () => {
      selectedIds.clear();
      renderView();
    });

    // Per-row Move To
    container.querySelectorAll('.inv-row-move').forEach((sel) => {
      sel.addEventListener('change', async (e) => {
        const targetMode = e.target.value;
        if (!targetMode) return;
        const pid = sel.dataset.id;
        const pname = sel.dataset.name || 'Product';
        const prodObj = allPublishedProducts.find((item) => item.id === pid);

        const performSingleMove = async (variantSettings = null) => {
          sel.disabled = true;
          try {
            const payload = variantSettings
              ? { sellingMode: targetMode, variantSettings }
              : { sellingMode: targetMode };
            const res = await updateProductSellingMode(pid, payload);
            const targetTab = res?.effectiveTab || (targetMode === 'regular' ? 'in_stock' : targetMode);
            const msg = res?.noSellableStockOnRegular
              ? `Moved "${pname}" to Regular Sale — kept in Stockout because sellable stock is 0.`
              : `Moved to ${MODE_LABELS[targetMode] || targetMode}`;
            showToast(msg);
            await renderInventory(container, activeTab);
            const bannerTarget = container.querySelector('.section-header');
            if (bannerTarget) {
              const note = document.createElement('div');
              note.className = 'card';
              note.style.cssText = 'padding:12px 16px;margin-bottom:14px;background:var(--success-bg);border-color:#BBF7D0;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;';
              note.innerHTML = `<span style="font-size:13px;font-weight:600;color:var(--success-text);">${msg}</span><button type="button" class="admin-btn inv-postmove-link" style="padding:5px 10px;font-size:12px;">Go to ${TABS.find((t) => t.id === targetTab)?.label || targetTab} →</button>`;
              bannerTarget.insertAdjacentElement('afterend', note);
              note.querySelector('.inv-postmove-link')?.addEventListener('click', () => renderInventory(container, targetTab));
            }
          } catch (err) {
            showToast(err?.message || 'Couldn’t save changes. Try again.', 'error');
            sel.value = '';
            sel.disabled = false;
            throw err;
          }
        };

        if (targetMode === 'preorder' && prodObj && (prodObj.variants || []).length > 0) {
          openPreorderVariantModal([prodObj], {
            onConfirm: async (byProduct) => {
              await performSingleMove(byProduct[pid] || []);
            },
            onCancel: () => {
              sel.value = '';
            },
          });
          return;
        }

        await performSingleMove();
      });
    });

    // Bulk Move Selected
    container.querySelector('#inv-bulk-move-btn')?.addEventListener('click', async () => {
      const targetMode = container.querySelector('#inv-bulk-target')?.value;
      if (!targetMode) {
        showToast('Select a target status first.', 'error');
        return;
      }
      const ids = Array.from(selectedIds);
      const label = MODE_LABELS[targetMode] || targetMode;

      const performBulkMove = async (variantSettingsByProduct = {}) => {
        const bulkBtn = container.querySelector('#inv-bulk-move-btn');
        if (bulkBtn) {
          bulkBtn.disabled = true;
          bulkBtn.textContent = 'Saving…';
        }
        try {
          const res = await bulkUpdateSellingMode(ids, targetMode, variantSettingsByProduct);
          const updatedCount = res?.updated?.length || 0;
          const failedList = res?.failed || [];

          if (failedList.length > 0) {
            const failSummary = failedList.map((f) => `• ${f.name}: ${f.reason}`).join('\n');
            alert(`Moved ${updatedCount} product(s) to ${label}.\n\n${failedList.length} failed:\n${failSummary}`);
          } else {
            showToast(`Moved ${updatedCount} product(s) to ${label}.`);
          }
          selectedIds.clear();
          await renderInventory(container, activeTab);
        } catch (err) {
          showToast(err?.message || 'Couldn’t save changes. Try again.', 'error');
          if (bulkBtn) {
            bulkBtn.disabled = false;
            bulkBtn.textContent = 'Move selected';
          }
          throw err;
        }
      };

      if (targetMode === 'preorder') {
        const selectedProducts = allPublishedProducts.filter((p) => selectedIds.has(p.id));
        openPreorderVariantModal(selectedProducts, {
          onConfirm: async (byProduct) => {
            await performBulkMove(byProduct);
          },
          onCancel: () => {},
        });
        return;
      }

      if (!confirm(`Move ${ids.length} selected product(s) to "${label}"?`)) {
        return;
      }
      await performBulkMove();
    });

    // Excel Export / Template / Import
    container.querySelector('#inv-export-btn')?.addEventListener('click', () => exportToExcel(inventory));
    container.querySelector('#inv-template-btn')?.addEventListener('click', () => downloadTemplate(inventory));
    container.querySelector('#inv-import-btn')?.addEventListener('click', () => openImportModal(inventory, () => renderInventory(container, activeTab)));

    container.querySelector('#inv-bulk-stock-btn')?.addEventListener('click', () => {
      const targets = allPublishedProducts.filter((p) => selectedIds.has(p.id));
      openBulkStockModal(targets, qtyMap, () => renderInventory(container, activeTab));
    });
    container.querySelectorAll('.inv-prod-bulk-stock').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prod = allPublishedProducts.find((p) => p.id === btn.dataset.pid);
        if (prod) openBulkStockModal([prod], qtyMap, () => renderInventory(container, activeTab));
      });
    });

    // Quick +/- and Edit Stock inside expanded rows
    container.querySelectorAll('.inv-dec, .inv-inc').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const entry = qtyMap[id];
        if (!entry) return;

        const newQty = btn.classList.contains('inv-inc') ? entry.qty + 1 : Math.max(0, entry.qty - 1);
        entry.qty = newQty;

        try {
          await updateInventory(id, { quantityAvailable: newQty });
          showToast('Changes saved.');
          renderInventory(container, activeTab);
        } catch {
          showToast('Couldn’t save changes. Try again.', 'error');
        }
      });
    });

    container.querySelectorAll('.inv-set').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const entry = qtyMap[id];
        if (!entry) return;

        const { overlay, panel, close } = openModal(`
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
            <p style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:700;color:var(--text-main);">Edit Stock</p>
            <button id="inv-edit-close" class="admin-btn" style="padding:5px 10px;">✕</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:14px;">
            <div>
              <label style="display:block;font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:5px;">Stock Available</label>
              <input id="inv-edit-qty" type="number" class="admin-input" value="${entry.qty}" min="${entry.reserved}" max="99999" style="font-size:18px;font-weight:700;" />
              <p style="font-size:11px;color:var(--text-secondary);margin-top:3px;">${entry.reserved} units currently reserved — cannot set below this.</p>
            </div>
            <div>
              <label style="display:block;font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:5px;">Low Stock Alert Threshold</label>
              <input id="inv-edit-threshold" type="number" class="admin-input" value="${entry.threshold}" min="0" max="9999" />
            </div>
            <div id="inv-edit-err" style="display:none;color:var(--error-text);font-size:12px;"></div>
            <button id="inv-edit-save" class="admin-btn primary" style="padding:10px;">Save Stock</button>
          </div>
        `);

        panel.style.maxWidth = '360px';
        overlay.querySelector('#inv-edit-close')?.addEventListener('click', close);

        overlay.querySelector('#inv-edit-save')?.addEventListener('click', async () => {
          const newQty = parseInt(overlay.querySelector('#inv-edit-qty').value, 10);
          const newThreshold = parseInt(overlay.querySelector('#inv-edit-threshold').value, 10);
          const errEl = overlay.querySelector('#inv-edit-err');

          if (isNaN(newQty) || newQty < 0) {
            errEl.textContent = 'Please enter a valid stock quantity.';
            errEl.style.display = 'block';
            return;
          }
          if (newQty < entry.reserved) {
            errEl.textContent = `Cannot set below reserved stock (${entry.reserved} units).`;
            errEl.style.display = 'block';
            return;
          }

          const saveBtn = overlay.querySelector('#inv-edit-save');
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';

          try {
            await updateInventory(id, {
              quantityAvailable: newQty,
              lowStockThreshold: isNaN(newThreshold) ? entry.threshold : newThreshold,
            });
            showToast('Changes saved.');
            close();
            renderInventory(container, activeTab);
          } catch {
            errEl.textContent = 'Couldn’t save changes. Try again.';
            errEl.style.display = 'block';
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Stock';
          }
        });
      });
    });
  }

  renderView();
}

function exportToExcel(inventory) {
  try {
    const rows = inventory.map(v => ({
      'SKU': v.sku,
      'Product Name': v.productName || 'Unassigned',
      'Mode': (v.mode || 'BEAR').toUpperCase(),
      'Colour': v.colour || '',
      'Size': v.size || '',
      'Quantity Available': v.quantityAvailable,
      'Quantity Reserved': v.quantityReserved,
      'Low Stock Threshold': v.lowStockThreshold,
      'Stock Health': v.quantityAvailable === 0 ? 'Out of Stock' : (v.quantityAvailable - v.quantityReserved) <= v.lowStockThreshold ? 'Low Stock' : 'In Stock'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 24 }, // SKU
      { wch: 30 }, // Product Name
      { wch: 10 }, // Mode
      { wch: 16 }, // Colour
      { wch: 8 },  // Size
      { wch: 18 }, // Quantity Available
      { wch: 18 }, // Quantity Reserved
      { wch: 20 }, // Low Stock Threshold
      { wch: 15 }, // Stock Health
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
    const filename = `BEAR_Inventory_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, filename);
    showToast(`Exported ${rows.length} variants to ${filename}`);
  } catch (err) {
    showToast('Failed to export inventory: ' + err.message, 'error');
  }
}

function downloadTemplate(inventory) {
  try {
    const rows = inventory.map(v => ({
      'SKU': v.sku,
      'Product Name': v.productName || '',
      'Size': v.size || '',
      'Colour': v.colour || '',
      'Quantity Available': v.quantityAvailable,
      'Low Stock Threshold': v.lowStockThreshold,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 24 }, // SKU
      { wch: 30 }, // Product Name
      { wch: 8 },  // Size
      { wch: 16 }, // Colour
      { wch: 18 }, // Quantity Available
      { wch: 20 }, // Low Stock Threshold
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory_Template');
    XLSX.writeFile(wb, 'BEAR_Inventory_Template.xlsx');
    showToast('Downloaded inventory template with catalog SKUs');
  } catch (err) {
    showToast('Failed to download template: ' + err.message, 'error');
  }
}

function findColumnValue(row, candidates) {
  const keys = Object.keys(row);
  for (const c of candidates) {
    const foundKey = keys.find(k => k.trim().toLowerCase() === c.toLowerCase());
    if (foundKey !== undefined && row[foundKey] !== undefined && row[foundKey] !== null) {
      return row[foundKey];
    }
  }
  return undefined;
}

function openImportModal(inventory, onComplete) {
  const skuMap = new Map();
  inventory.forEach(v => {
    if (v.sku) skuMap.set(v.sku.toUpperCase().trim(), v);
  });

  const modalHtml = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;">
      <div>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:700;color:var(--text-main);display:flex;align-items:center;gap:8px;">
          <span style="color:var(--pending-text);display:inline-flex;">${getIcon('cloudUpload')}</span>
          Import Inventory from Excel / CSV
        </p>
        <p style="font-size:12px;color:var(--text-secondary);margin-top:4px;">
          Upload an Excel (.xlsx, .xls) or CSV file. Supported columns: <strong>SKU</strong>, <strong>Quantity Available</strong> (or <strong>Stock</strong>), and optional <strong>Low Stock Threshold</strong>.
        </p>
      </div>
      <button id="import-modal-close" class="admin-btn" style="padding:4px 8px;font-size:12px;">✕</button>
    </div>

    <!-- Drop Zone -->
    <div id="import-drop-zone" style="border:2px dashed var(--border-subtle);background:#FAFAFA;padding:30px 20px;text-align:center;cursor:pointer;transition:border-color 0.2s, background 0.2s;margin-bottom:16px;border-radius:4px;">
      <span style="font-size:36px;color:var(--text-secondary);margin-bottom:6px;display:inline-block;">${getIcon('table')}</span>
      <p style="font-family:'Space Grotesk',sans-serif;font-size:13px;font-weight:600;color:var(--text-main);margin-bottom:4px;">
        Click to browse or drag & drop Excel / CSV file here
      </p>
      <p style="font-size:11px;color:var(--text-secondary);">Formats: .xlsx, .xls, .csv</p>
      <input type="file" id="import-file-input" accept=".xlsx,.xls,.csv" style="display:none;" />
    </div>

    <!-- Summary Bar -->
    <div id="import-summary-bar" style="display:none;margin-bottom:14px;padding:12px 16px;background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:4px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span id="import-file-name" style="font-family:'Space Grotesk',sans-serif;font-size:12px;font-weight:600;color:var(--text-main);"></span>
        <button id="import-reselect-btn" class="admin-btn" style="padding:2px 8px;font-size:11px;">Select Another File</button>
      </div>
      <div style="display:flex;gap:16px;font-size:12px;flex-wrap:wrap;">
        <div style="color:var(--text-secondary);"><strong id="sum-total" style="color:var(--text-main);font-family:'Space Grotesk',sans-serif;">0</strong> total rows</div>
        <div style="color:var(--success-text);"><strong id="sum-valid" style="color:var(--success-text);font-family:'Space Grotesk',sans-serif;">0</strong> valid updates</div>
        <div style="color:var(--error-text);"><strong id="sum-errors" style="color:var(--error-text);font-family:'Space Grotesk',sans-serif;">0</strong> errors / warnings</div>
      </div>
    </div>

    <!-- Preview Table -->
    <div id="import-preview-wrapper" style="display:none;max-height:320px;overflow-y:auto;border:1px solid var(--border-subtle);margin-bottom:18px;border-radius:4px;">
      <table style="width:100%;font-size:12px;">
        <thead>
          <tr style="background:#121214;position:sticky;top:0;z-index:1;">
            <th style="padding:8px 10px;">SKU</th>
            <th style="padding:8px 10px;">Product Name</th>
            <th style="padding:8px 10px;text-align:right;">Current</th>
            <th style="padding:8px 10px;text-align:right;">New Stock</th>
            <th style="padding:8px 10px;text-align:right;">Reserved</th>
            <th style="padding:8px 10px;text-align:center;">Status</th>
          </tr>
        </thead>
        <tbody id="import-preview-tbody"></tbody>
      </table>
    </div>

    <!-- Actions -->
    <div style="display:flex;justify-content:flex-end;gap:10px;align-items:center;">
      <button id="import-cancel-btn" class="admin-btn">Cancel</button>
      <button id="import-apply-btn" class="admin-btn primary" disabled style="display:inline-flex;align-items:center;gap:6px;">
        ${getIcon('check')}
        <span>Apply Bulk Stock Update</span>
      </button>
    </div>
  `;

  const { overlay, panel, close } = openModal(modalHtml);
  panel.style.maxWidth = '780px';

  overlay.querySelector('#import-modal-close')?.addEventListener('click', close);
  overlay.querySelector('#import-cancel-btn')?.addEventListener('click', close);

  const fileInput = overlay.querySelector('#import-file-input');
  const dropZone = overlay.querySelector('#import-drop-zone');
  const summaryBar = overlay.querySelector('#import-summary-bar');
  const fileNameEl = overlay.querySelector('#import-file-name');
  const sumTotalEl = overlay.querySelector('#sum-total');
  const sumValidEl = overlay.querySelector('#sum-valid');
  const sumErrorsEl = overlay.querySelector('#sum-errors');
  const previewWrapper = overlay.querySelector('#import-preview-wrapper');
  const previewTbody = overlay.querySelector('#import-preview-tbody');
  const applyBtn = overlay.querySelector('#import-apply-btn');
  const reselectBtn = overlay.querySelector('#import-reselect-btn');

  dropZone?.addEventListener('click', () => fileInput?.click());
  reselectBtn?.addEventListener('click', () => fileInput?.click());

  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.style.borderColor = 'var(--pending-text)';
    dropZone.style.background = '#1c1917';
  });

  dropZone?.addEventListener('dragleave', () => {
    dropZone.style.borderColor = 'var(--border-subtle)';
    dropZone.style.background = '#FAFAFA';
  });

  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.style.borderColor = 'var(--border-subtle)';
    dropZone.style.background = '#FAFAFA';
    if (e.dataTransfer?.files?.length) {
      processFile(e.dataTransfer.files[0]);
    }
  });

  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.length) {
      processFile(fileInput.files[0]);
    }
  });

  let parsedItemsToApply = [];

  function processFile(file) {
    if (!file) return;
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const buffer = e.target.result;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        if (!sheetName) {
          throw new Error('Workbook contains no sheets.');
        }

        const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });
        if (!rawRows || rawRows.length === 0) {
          throw new Error('Sheet is empty or has no recognizable data rows.');
        }

        parseAndRenderRows(file.name, rawRows);
      } catch (err) {
        showToast('Error parsing file: ' + err.message, 'error');
      }
    };

    reader.readAsArrayBuffer(file);
  }

  function parseAndRenderRows(fileName, rawRows) {
    const skuCandidates = ['sku', 'variant sku', 'item sku', 'code', 'product sku', 'barcode'];
    const qtyCandidates = ['quantity available', 'quantity_available', 'available stock', 'stock', 'quantity', 'qty', 'units', 'available', 'available_stock', 'new stock', 'new_stock'];
    const thresholdCandidates = ['low stock threshold', 'low_stock_threshold', 'threshold', 'low stock', 'min stock', 'alert threshold'];

    const parsedList = [];
    let validCount = 0;
    let errorCount = 0;

    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      const rawSku = findColumnValue(row, skuCandidates);
      const rawQty = findColumnValue(row, qtyCandidates);
      const rawThresh = findColumnValue(row, thresholdCandidates);

      // Skip completely empty rows
      if (rawSku === undefined && rawQty === undefined) continue;

      const sku = String(rawSku || '').trim().toUpperCase();
      const variant = skuMap.get(sku);

      let isValid = false;
      let statusText = '';
      let statusColor = 'var(--error-text)';
      let parsedQty = null;
      let parsedThresh = null;

      if (!sku) {
        statusText = 'Missing SKU';
      } else if (!variant) {
        statusText = 'SKU Not in Catalog';
      } else if (rawQty === undefined || rawQty === '') {
        statusText = 'Missing Quantity';
      } else {
        parsedQty = parseInt(rawQty, 10);
        if (isNaN(parsedQty) || parsedQty < 0) {
          statusText = `Invalid Qty (${rawQty})`;
        } else if (parsedQty < variant.quantityReserved) {
          statusText = `Conflict: ${parsedQty} < ${variant.quantityReserved} reserved`;
          statusColor = 'var(--pending-text)';
        } else {
          isValid = true;
          statusText = 'Ready';
          statusColor = 'var(--success-text)';
        }
      }

      if (rawThresh !== undefined && rawThresh !== '') {
        const pt = parseInt(rawThresh, 10);
        if (!isNaN(pt) && pt >= 0) parsedThresh = pt;
      }

      if (isValid) {
        validCount++;
        parsedList.push({
          sku,
          variantId: variant.variantId,
          productName: variant.productName,
          size: variant.size,
          colour: variant.colour,
          currentQty: variant.quantityAvailable,
          reserved: variant.quantityReserved,
          newQty: parsedQty,
          threshold: parsedThresh,
          isValid: true,
          statusText,
          statusColor,
        });
      } else {
        errorCount++;
        parsedList.push({
          sku: sku || '—',
          productName: variant ? variant.productName : '—',
          size: variant ? variant.size : '—',
          colour: variant ? variant.colour : '—',
          currentQty: variant ? variant.quantityAvailable : '—',
          reserved: variant ? variant.quantityReserved : '—',
          newQty: rawQty !== undefined ? rawQty : '—',
          threshold: parsedThresh,
          isValid: false,
          statusText,
          statusColor,
        });
      }
    }

    parsedItemsToApply = parsedList.filter(item => item.isValid);

    // Update UI elements
    dropZone.style.display = 'none';
    summaryBar.style.display = 'block';
    previewWrapper.style.display = 'block';

    fileNameEl.textContent = fileName;
    sumTotalEl.textContent = parsedList.length;
    sumValidEl.textContent = validCount;
    sumErrorsEl.textContent = errorCount;

    previewTbody.innerHTML = parsedList.map(item => `
      <tr style="background:${item.isValid ? 'transparent' : 'rgba(239,68,68,0.06)'};">
        <td style="font-family:'Space Grotesk',sans-serif;font-weight:600;color:${item.isValid ? 'var(--text-main)' : 'var(--error-text)'};">${item.sku}</td>
        <td style="color:var(--text-secondary);">${item.productName} <span style="font-size:10px;color:var(--text-secondary);">${item.size || ''} ${item.colour || ''}</span></td>
        <td style="text-align:right;color:var(--text-secondary);">${item.currentQty}</td>
        <td style="text-align:right;font-weight:700;color:${item.isValid ? 'var(--success-text)' : 'var(--error-text)'};font-family:'Space Grotesk',sans-serif;">${item.newQty}</td>
        <td style="text-align:right;color:var(--text-secondary);">${item.reserved}</td>
        <td style="text-align:center;">
          <span style="display:inline-block;padding:2px 6px;border-radius:2px;font-size:10px;font-family:'Space Grotesk',sans-serif;font-weight:700;color:${item.statusColor};background:${item.statusColor}15;border:1px solid ${item.statusColor}30;">
            ${item.statusText}
          </span>
        </td>
      </tr>
    `).join('');

    if (parsedItemsToApply.length > 0) {
      applyBtn.removeAttribute('disabled');
      applyBtn.innerHTML = `
        ${getIcon('check')}
        <span>Apply Stock Update (${parsedItemsToApply.length} items)</span>
      `;
    } else {
      applyBtn.setAttribute('disabled', 'true');
      applyBtn.innerHTML = `
        ${getIcon('block')}
        <span>No Valid Rows to Apply</span>
      `;
    }
  }

  applyBtn?.addEventListener('click', async () => {
    if (parsedItemsToApply.length === 0) return;

    applyBtn.setAttribute('disabled', 'true');
    applyBtn.innerHTML = `<span class="spinner" style="width:14px;height:14px;display:inline-block;vertical-align:middle;margin-right:6px;"></span> Updating Supabase...`;

    try {
      const payload = parsedItemsToApply.map(item => ({
        sku: item.sku,
        variantId: item.variantId,
        quantityAvailable: item.newQty,
        lowStockThreshold: typeof item.threshold === 'number' ? item.threshold : undefined,
      }));

      const res = await bulkImportInventory(payload);
      showToast(`Successfully updated stock for ${res.updatedCount} variants!`);
      close();
      if (typeof onComplete === 'function') onComplete();
    } catch (err) {
      showToast('Import failed: ' + err.message, 'error');
      applyBtn.removeAttribute('disabled');
      applyBtn.innerHTML = `
        ${getIcon('check')}
        <span>Apply Stock Update (${parsedItemsToApply.length} items)</span>
      `;
    }
  });
}
