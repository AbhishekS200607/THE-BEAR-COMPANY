import { getOrders, updateOrderStatus, bulkUpdateOrderStatus, deleteOrder, bulkDeleteOrders } from '../services/adminService.js';
import { fmtCurrency, fmtDate, statusBadge, timeAgo, spinner, openModal, showToast } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

const STATUSES = ['all', 'pending_whatsapp', 'confirmed', 'processing', 'shipped', 'delivered', 'expired', 'cancelled', 'preorders'];

function fmtIST(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }) + ' IST';
  } catch {
    return fmtDate(iso);
  }
}

function isExpiredOrder(o) {
  if (o.status === 'expired') return true;
  if (o.status === 'pending_whatsapp' && o.reservationExpiresAt) {
    return new Date(o.reservationExpiresAt).getTime() <= Date.now();
  }
  return false;
}

export async function renderOrders(container, initialStatus = 'all') {
  if (window.__adminNavState?.section === 'orders' && window.__adminNavState.filter) {
    initialStatus = window.__adminNavState.filter;
    window.__adminNavState = null;
  }
  container.innerHTML = spinner();
  const { orders = [], _error } = await getOrders('all');

  if (_error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <span style="font-size:32px;color:var(--error-text);margin-bottom:12px;display:flex;justify-content:center;">${getIcon('orders')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load this list.</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${_error}</p>
        <button id="order-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#order-retry-btn')?.addEventListener('click', () => renderOrders(container, initialStatus));
    return;
  }

  // State management for Search, Sort, Filter, and Select All
  let currentStatus = initialStatus;
  let searchQuery = '';
  let sortBy = 'newest';
  const selectedIds = new Set();

  function isPreorderOrder(o) {
    return Boolean(o.isPreorder || (o.orderNumber || '').includes('-PRE-') || (o.items || []).some((i) => i.isPreorder));
  }

  function getFilteredAndSorted() {
    return orders
      .filter(o => {
        if (currentStatus === 'preorders') {
          if (!isPreorderOrder(o)) return false;
        } else if (currentStatus !== 'all' && o.status !== currentStatus) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchNum = (o.orderNumber || '').toLowerCase().includes(q);
          const matchName = (o.customerName || '').toLowerCase().includes(q);
          const matchPhone = (o.customerPhone || '').toLowerCase().includes(q);
          const matchAddr = (o.shippingAddress || '').toLowerCase().includes(q);
          const matchNotes = (o.adminNotes || '').toLowerCase().includes(q);
          const matchCity = (o.deliveryCity || '').toLowerCase().includes(q);
          if (!matchNum && !matchName && !matchPhone && !matchAddr && !matchNotes && !matchCity) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'newest') return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        if (sortBy === 'oldest') return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
        if (sortBy === 'amount_desc') return (b.totalAmount || 0) - (a.totalAmount || 0);
        if (sortBy === 'amount_asc') return (a.totalAmount || 0) - (b.totalAmount || 0);
        if (sortBy === 'order_num') return (b.orderNumber || '').localeCompare(a.orderNumber || '');
        if (sortBy === 'customer_asc') return (a.customerName || '').localeCompare(b.customerName || '');
        return 0;
      });
  }

  function exportOrdersToCsv(selectedOrders) {
    const headers = ['Order Number', 'Date', 'Customer Name', 'Phone', 'Email', 'Status', 'Total (INR)', 'Items'];
    const rows = selectedOrders.map(o => {
      const itemsSummary = (o.items || []).map(i => `${i.name || 'Item'} (${i.size}/${i.colour}) x${i.qty}`).join('; ');
      return [
        `"${o.orderNumber || ''}"`,
        `"${new Date(o.createdAt).toLocaleString('en-IN')}"`,
        `"${(o.customerName || '').replace(/"/g, '""')}"`,
        `"${o.customerPhone || ''}"`,
        `"${o.customerEmail || ''}"`,
        `"${o.status || ''}"`,
        o.totalAmount || 0,
        `"${itemsSummary.replace(/"/g, '""')}"`
      ].join(',');
    });
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `bear_orders_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function renderView() {
    const displayed = getFilteredAndSorted();
    const allVisibleSelected = displayed.length > 0 && displayed.every(o => selectedIds.has(o.id));

    // Status counts for pills
    const counts = {};
    STATUSES.forEach(s => {
      if (s === 'all') counts[s] = orders.length;
      else if (s === 'preorders') counts[s] = orders.filter(isPreorderOrder).length;
      else counts[s] = orders.filter(o => o.status === s).length;
    });

    container.innerHTML = `
      <!-- Header -->
      <div class="section-header">
        <div>
          <h1 class="section-title">All Orders</h1>
          <p class="section-subtitle">${orders.length} total orders · ${displayed.length} shown</p>
        </div>
      </div>

      <!-- Controls Bar: Search, Sort & Reset -->
      <div class="card" style="padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
        
        <!-- Live Search Input -->
        <div style="position:relative;flex:1;min-width:240px;max-width:380px;">
          <span style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-secondary);display:flex;align-items:center;pointer-events:none;">
            ${getIcon('search')}
          </span>
          <input 
            id="order-search-input" 
            class="admin-input" 
            type="text" 
            placeholder="Search by order #, customer name, phone, city..." 
            value="${searchQuery}" 
            style="padding-left:34px;padding-right:28px;width:100%;" 
          />
          ${searchQuery ? `
            <button id="clear-order-search-btn" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--text-secondary);cursor:pointer;padding:2px;display:flex;align-items:center;">
              ${getIcon('close')}
            </button>
          ` : ''}
        </div>

        <!-- Sort Dropdown -->
        <div style="display:flex;gap:8px;align-items:center;">
          <select id="sort-orders" class="admin-select" style="width:auto;">
            <option value="newest" ${sortBy === 'newest' ? 'selected' : ''}>Sort: Newest First</option>
            <option value="oldest" ${sortBy === 'oldest' ? 'selected' : ''}>Sort: Oldest First</option>
            <option value="amount_desc" ${sortBy === 'amount_desc' ? 'selected' : ''}>Amount: High → Low</option>
            <option value="amount_asc" ${sortBy === 'amount_asc' ? 'selected' : ''}>Amount: Low → High</option>
            <option value="order_num" ${sortBy === 'order_num' ? 'selected' : ''}>Order # (Recent)</option>
            <option value="customer_asc" ${sortBy === 'customer_asc' ? 'selected' : ''}>Customer Name: A → Z</option>
          </select>

          ${(searchQuery || sortBy !== 'newest' || currentStatus !== 'all') ? `
            <button id="reset-order-filters-btn" class="admin-btn" title="Clear filters">
              Clear filters
            </button>
          ` : ''}
        </div>
      </div>

      <!-- Status Filter Tabs with Counts -->
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;">
        ${STATUSES.map(s => {
          const isActive = s === currentStatus;
          const count = counts[s] || 0;
          const labelText = s === 'pending_whatsapp' ? 'Awaiting confirmation' : s.replace(/_/g, ' ');
          return `
            <button type="button" data-status="${s}" class="admin-btn order-filter-btn ${isActive ? 'primary' : ''}" style="padding:6px 12px;font-size:12px;text-transform:capitalize;">
              <span>${labelText}</span>
              <span style="background:${isActive ? 'rgba(255,255,255,0.2)' : '#F4F4F5'};color:${isActive ? '#fff' : 'var(--text-secondary)'};padding:1px 6px;border-radius:9999px;font-size:11px;">${count}</span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Sticky Batch Action Bar (when orders are selected) -->
      ${selectedIds.size > 0 ? `
        <div class="card" style="border-color:var(--text-main);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <div style="display:flex;align-items:center;gap:12px;">
            <span style="font-size:13px;font-weight:700;color:var(--text-main);display:flex;align-items:center;gap:6px;">
              ${getIcon('check')}
              <span>${selectedIds.size} order${selectedIds.size > 1 ? 's' : ''} selected</span>
            </span>
            <button id="batch-clear-orders-btn" class="admin-btn" style="padding:4px 10px;font-size:12px;">
              Deselect All
            </button>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:6px;">
              <select id="bulk-status-select" class="admin-select" style="width:auto;">
                <option value="">— Move Selected To —</option>
                <option value="confirmed">Confirmed</option>
                <option value="processing">Processing</option>
                <option value="shipped">Shipped</option>
                <option value="delivered">Delivered</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <button id="apply-bulk-status-btn" class="admin-btn primary" style="padding:7px 12px;font-size:12px;">
                Apply
              </button>
            </div>

            <button id="export-selected-csv-btn" class="admin-btn" style="padding:7px 12px;font-size:12px;" title="Export selected orders to CSV">
              ${getIcon('download')}
              <span>Export CSV</span>
            </button>

            <button id="bulk-delete-orders-btn" class="admin-btn" style="padding:7px 12px;font-size:12px;color:var(--error-text);border-color:#FECACA;background:var(--error-bg);" title="Permanently delete selected orders">
              <span>Delete Selected</span>
            </button>
          </div>
        </div>
      ` : ''}

      <!-- Orders Data Table -->
      <div class="card table-scroll">
        <table>
          <thead>
            <tr>
              <th style="width:38px;padding:10px 8px 10px 14px;">
                <input 
                  type="checkbox" 
                  id="select-all-orders-checkbox" 
                  ${allVisibleSelected ? 'checked' : ''} 
                  style="cursor:pointer;accent-color:#18181B;width:15px;height:15px;" 
                  title="Select all ${displayed.length} visible orders" 
                />
              </th>
              <th class="order-sortable-header" data-sort="order_num" style="cursor:pointer;">
                <span style="display:inline-flex;align-items:center;gap:4px;">
                  <span>Order reference</span>
                  ${sortBy === 'order_num' ? getIcon('chevronDown') : getIcon('arrowUpDown')}
                </span>
              </th>
              <th class="order-sortable-header" data-sort="customer_asc" style="cursor:pointer;">
                <span style="display:inline-flex;align-items:center;gap:4px;">
                  <span>Customer</span>
                  ${sortBy === 'customer_asc' ? getIcon('chevronUp') : getIcon('arrowUpDown')}
                </span>
              </th>
              <th>Order type</th>
              <th>Status</th>
              <th class="order-sortable-header" data-sort="amount" style="cursor:pointer;">
                <span style="display:inline-flex;align-items:center;gap:4px;">
                  <span>Total</span>
                  ${sortBy === 'amount_desc' ? getIcon('chevronDown') : sortBy === 'amount_asc' ? getIcon('chevronUp') : getIcon('arrowUpDown')}
                </span>
              </th>
              <th class="order-sortable-header" data-sort="newest" style="cursor:pointer;">
                <span style="display:inline-flex;align-items:center;gap:4px;">
                  <span>Date</span>
                  ${sortBy === 'newest' ? getIcon('chevronDown') : sortBy === 'oldest' ? getIcon('chevronUp') : ''}
                </span>
              </th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${displayed.length === 0 ? `
              <tr>
                <td colspan="8" style="text-align:center;color:var(--text-secondary);padding:40px 16px;">
                  <div style="display:flex;flex-direction:column;align-items:center;gap:8px;">
                    <span>${getIcon('orders')}</span>
                    <p style="font-size:14px;color:var(--text-main);font-weight:500;">No results match these filters.</p>
                    ${(searchQuery || sortBy !== 'newest' || currentStatus !== 'all') ? `
                      <button type="button" id="empty-clear-order-filters-btn" class="admin-btn">Clear filters</button>
                    ` : ''}
                  </div>
                </td>
              </tr>
            ` : displayed.map(o => {
              const isSelected = selectedIds.has(o.id);
              const preorder = isPreorderOrder(o);
              return `
              <tr style="${isSelected ? 'background:var(--nav-active-bg);' : ''}">
                <td style="width:38px;padding:11px 8px 11px 14px;">
                  <input 
                    type="checkbox" 
                    class="order-row-checkbox" 
                    data-id="${o.id}" 
                    ${isSelected ? 'checked' : ''} 
                    style="cursor:pointer;accent-color:#18181B;width:15px;height:15px;" 
                  />
                </td>
                <td style="font-family:monospace;font-weight:600;color:var(--text-main);">
                  ${o.orderNumber}
                </td>
                <td>
                  <p style="color:var(--text-main);font-weight:600;">${o.customerName}</p>
                  <p style="font-size:12px;color:var(--text-secondary);">${o.customerPhone}</p>
                </td>
                <td>
                  <span class="badge ${preorder ? 'badge-amber' : 'badge-zinc'}">${preorder ? 'Preorder' : 'Regular'}</span>
                </td>
                <td>
                  ${statusBadge(isExpiredOrder(o) ? 'expired' : o.status)}
                  ${o.status === 'pending_whatsapp' && o.reservationExpiresAt ? `
                    <div style="font-size:11px;color:${isExpiredOrder(o) ? '#b91c1c' : 'var(--text-secondary)'};margin-top:4px;">
                      ${isExpiredOrder(o) ? 'Expired: ' : 'Expires: '}${fmtIST(o.reservationExpiresAt)}
                    </div>
                  ` : ''}
                  ${o.adminNotes && o.adminNotes.includes('[CANCELLATION REQUESTED]')
                    ? `<div class="badge badge-red" style="margin-top:4px;">Cancellation Requested</div>`
                    : ''}
                </td>
                <td style="font-weight:600;color:var(--text-main);">
                  ${fmtCurrency(o.totalAmount)}
                </td>
                <td style="color:var(--text-secondary);font-size:13px;">${fmtDate(o.createdAt)}</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="admin-btn order-view-btn" data-id="${o.id}" style="padding:5px 10px;font-size:12px;">View &amp; Update</button>
                    ${preorder && o.status === 'confirmed' ? `
                      <button class="admin-btn order-move-topack-btn" data-id="${o.id}" style="padding:5px 10px;font-size:12px;background:#18181B;color:#fff;border-color:#18181B;" title="Preorder item is physically ready — move to Fulfilment To Pack">Move to To Pack</button>
                    ` : ''}
                    <a href="https://wa.me/91${o.customerPhone}?text=${encodeURIComponent(`Hi ${o.customerName}, regarding your BEAR order ${o.orderNumber}`)}" target="_blank" rel="noopener noreferrer" class="admin-btn" style="padding:5px 10px;font-size:12px;color:var(--success-text);" title="Open WhatsApp (does not change order status)">WhatsApp</a>
                  </div>
                </td>
              </tr>
            `;}).join('')}
          </tbody>
        </table>
      </div>
    `;

    // ── Bind Event Listeners ──────────────────────────────────────────────────
    
    // Live Search
    const searchInput = container.querySelector('#order-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        renderView();
        const updatedInput = container.querySelector('#order-search-input');
        if (updatedInput) {
          updatedInput.focus();
          updatedInput.setSelectionRange(updatedInput.value.length, updatedInput.value.length);
        }
      });
    }

    container.querySelector('#clear-order-search-btn')?.addEventListener('click', () => {
      searchQuery = '';
      renderView();
    });

    // Sort Dropdown
    container.querySelector('#sort-orders')?.addEventListener('change', (e) => {
      sortBy = e.target.value;
      renderView();
    });

    // Reset Button
    container.querySelector('#reset-order-filters-btn')?.addEventListener('click', () => {
      searchQuery = '';
      currentStatus = 'all';
      sortBy = 'newest';
      renderView();
    });
    container.querySelector('#empty-clear-order-filters-btn')?.addEventListener('click', () => {
      searchQuery = '';
      currentStatus = 'all';
      sortBy = 'newest';
      renderView();
    });

    // Status Filter Tabs
    container.querySelectorAll('.order-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        currentStatus = btn.dataset.status;
        renderView();
      });
    });

    // Clickable table header sorting
    container.querySelectorAll('.order-sortable-header').forEach(th => {
      th.addEventListener('click', () => {
        const type = th.dataset.sort;
        if (type === 'amount') {
          sortBy = sortBy === 'amount_desc' ? 'amount_asc' : 'amount_desc';
        } else if (type === 'order_num') {
          sortBy = sortBy === 'order_num' ? 'newest' : 'order_num';
        } else if (type === 'customer_asc') {
          sortBy = sortBy === 'customer_asc' ? 'newest' : 'customer_asc';
        } else if (type === 'newest') {
          sortBy = sortBy === 'newest' ? 'oldest' : 'newest';
        }
        renderView();
      });
    });

    // Master Select All Checkbox
    container.querySelector('#select-all-orders-checkbox')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      displayed.forEach(o => {
        if (checked) selectedIds.add(o.id);
        else selectedIds.delete(o.id);
      });
      renderView();
    });

    // Row Checkboxes
    container.querySelectorAll('.order-row-checkbox').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const id = cb.dataset.id;
        if (e.target.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        renderView();
      });
    });

    // Batch Actions
    container.querySelector('#batch-clear-orders-btn')?.addEventListener('click', () => {
      selectedIds.clear();
      renderView();
    });

    container.querySelector('#apply-bulk-status-btn')?.addEventListener('click', async () => {
      const newStatus = container.querySelector('#bulk-status-select')?.value;
      if (!newStatus) {
        showToast('Please select a target status first', 'error');
        return;
      }
      const ids = Array.from(selectedIds);
      if (confirm(`Update status of ${ids.length} order(s) to "${newStatus}"?`)) {
        try {
          await bulkUpdateOrderStatus(ids, newStatus, 'Bulk status update via admin console');
          showToast(`Updated ${ids.length} order(s) to ${newStatus}.`);
          selectedIds.clear();
          renderOrders(container, currentStatus);
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    container.querySelector('#export-selected-csv-btn')?.addEventListener('click', () => {
      const selectedOrders = orders.filter(o => selectedIds.has(o.id));
      exportOrdersToCsv(selectedOrders);
      showToast(`Exported ${selectedOrders.length} order(s) to CSV.`);
    });

    container.querySelector('#bulk-delete-orders-btn')?.addEventListener('click', async () => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;
      if (!confirm(`Permanently delete ${ids.length} selected order(s)? This cannot be undone.`)) return;
      try {
        await bulkDeleteOrders(ids);
        selectedIds.clear();
        showToast(`Deleted ${ids.length} order(s).`);
        renderOrders(container, currentStatus);
      } catch (err) {
        showToast('Failed to delete selected orders: ' + err.message, 'error');
      }
    });

    // View & Update Modal
    container.querySelectorAll('.order-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const order = orders.find(x => x.id === btn.dataset.id);
        if (order) openOrderModal(order, () => renderOrders(container, currentStatus));
      });
    });

    // Move confirmed preorder into Fulfilment -> To Pack
    container.querySelectorAll('.order-move-topack-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = 'Moving...';
        try {
          await updateOrderStatus(id, { status: 'processing' });
          showToast('Preorder moved to Fulfilment → To Pack.');
          renderOrders(container, currentStatus);
        } catch (err) {
          showToast('Failed to move preorder: ' + err.message, true);
          btn.disabled = false;
          btn.textContent = 'Move to To Pack';
        }
      });
    });
  }

  // Initial render
  renderView();
}

function openOrderModal(order, onUpdate) {
  const { overlay, close } = openModal(`
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;">
      <div>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);">Order ${order.orderNumber}</p>
        <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
          ${statusBadge(order.status)}
          <span style="font-size:12px;color:var(--text-secondary);">Placed ${fmtDate(order.createdAt)}</span>
        </div>
      </div>
      <button id="modal-close" class="admin-btn" style="padding:5px 10px;">✕</button>
    </div>

    ${order.adminNotes && order.adminNotes.includes('[CANCELLATION REQUESTED]') ? `
      <div style="background:var(--error-bg);border:1px solid #FECACA;padding:12px 14px;margin-bottom:14px;border-radius:8px;">
        <p style="color:var(--error-text);font-weight:700;font-size:12px;margin-bottom:4px;">Customer Requested Cancellation via WhatsApp</p>
        <p style="color:var(--error-text);font-size:13px;line-height:1.4;">${order.adminNotes.split('\n')[0]}</p>
      </div>
    ` : ''}

    <!-- 1. Items -->
    <div class="card" style="padding:14px;margin-bottom:12px;">
      <p style="font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;margin-bottom:8px;">Items</p>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${(order.items || []).map(item => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--border-subtle);">
            <div>
              <p style="color:var(--text-main);font-size:14px;font-weight:600;">${item.name}</p>
              <p style="color:var(--text-secondary);font-size:12.5px;">Colour: ${item.colour || 'Standard'} · Size: ${item.size || 'M'} · Qty: ${item.qty}</p>
            </div>
            <p style="font-weight:600;color:var(--text-main);">${fmtCurrency(item.price * item.qty)}</p>
          </div>
        `).join('')}
      </div>
      <div style="display:flex;justify-content:space-between;padding-top:10px;">
        <span style="color:var(--text-secondary);font-size:13px;font-weight:600;">Order Total</span>
        <span style="font-family:'Space Grotesk',sans-serif;font-weight:700;color:var(--text-main);font-size:16px;">${fmtCurrency(order.totalAmount)}</span>
      </div>
    </div>

    <!-- 2. Customer & Address -->
    <div class="card" style="padding:14px;margin-bottom:12px;">
      <p style="font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;margin-bottom:6px;">Customer &amp; address</p>
      <p style="color:var(--text-main);font-size:14px;font-weight:600;">${order.customerName}</p>
      <p style="color:var(--text-secondary);font-size:13px;">+91 ${order.customerPhone}${order.customerEmail ? ' · ' + order.customerEmail : ''}</p>
      <p style="color:var(--text-main);font-size:13px;margin-top:6px;">${order.shippingAddress || 'Address not recorded'}</p>
    </div>

    <!-- 3. WhatsApp (does not alter recorded order status) -->
    <div class="card" style="padding:14px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
      <div>
        <p style="font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;">WhatsApp</p>
        <p style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Opening WhatsApp leaves the order status unchanged until you save below.</p>
      </div>
      <a href="https://wa.me/91${order.customerPhone}?text=${encodeURIComponent(`Hi ${order.customerName}, regarding your BEAR order ${order.orderNumber}`)}" target="_blank" rel="noopener noreferrer" class="admin-btn" style="color:var(--success-text);border-color:#BBF7D0;background:var(--success-bg);">
        Open WhatsApp
      </a>
    </div>

    <!-- 4. Shipping & tracking + 5. Internal notes -->
    <form id="order-update-form" class="card" style="padding:14px;">
      <p style="font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;margin-bottom:12px;">Shipping &amp; tracking</p>

      <div style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label for="m-status" style="display:block;font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">Order Status</label>
          <select id="m-status" class="admin-select">
            <option value="pending_whatsapp" ${order.status === 'pending_whatsapp' ? 'selected' : ''}>Awaiting Confirmation (WhatsApp)</option>
            <option value="confirmed" ${order.status === 'confirmed' ? 'selected' : ''}>Confirmed</option>
            <option value="processing" ${order.status === 'processing' ? 'selected' : ''}>Processing</option>
            <option value="shipped" ${order.status === 'shipped' ? 'selected' : ''}>Shipped</option>
            <option value="delivered" ${order.status === 'delivered' ? 'selected' : ''}>Delivered</option>
            <option value="cancelled" ${order.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
          </select>
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Courier Partner</label>
          <input id="m-carrier" type="text" list="m-carrier-list" class="admin-input" placeholder="e.g. DTDC" value="${order.carrierName || ''}" />
          <datalist id="m-carrier-list">
            <option value="DTDC"></option>
            <option value="India Post"></option>
            <option value="Delhivery"></option>
            <option value="BlueDart"></option>
            <option value="Shadowfax"></option>
          </datalist>
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Consignment / Tracking Number</label>
          <input id="m-tracking" type="text" class="admin-input" placeholder="e.g. D12345678" value="${order.trackingNumber || ''}" />
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Tracking Link (Optional)</label>
          <input id="m-tracking-url" type="url" class="admin-input" placeholder="https://..." value="${order.trackingUrl || ''}" />
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Dispatch Date (Optional)</label>
          <input id="m-dispatch-date" type="date" class="admin-input" value="${order.dispatchedAt ? new Date(order.dispatchedAt).toISOString().slice(0, 10) : ''}" />
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Delivery Charge (₹, Optional)</label>
          <input id="m-delivery-fee" type="number" min="0" step="1" class="admin-input" placeholder="e.g. 60 (leave blank for 0)" value="${order.deliveryFee != null ? order.deliveryFee : ''}" />
        </div>

        <div>
          <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Admin Internal Notes</label>
          <textarea id="m-notes" class="admin-input" rows="2" style="resize:none;" placeholder="Notes regarding customer or fulfillment...">${order.adminNotes || ''}</textarea>
        </div>

        <button type="submit" id="m-save-btn" class="admin-btn primary" style="justify-content:center;padding:10px;margin-top:6px;">
          Save Order Changes
        </button>

        <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:10px;margin-top:4px;border-top:1px solid var(--border-subtle);">
          ${order.status !== 'cancelled' && order.status !== 'delivered' ? `
            <button type="button" id="m-cancel-order-btn" class="admin-btn" style="padding:7px 12px;font-size:12px;color:var(--error-text);border-color:#FECACA;">
              Cancel Order
            </button>
          ` : ''}
          <button type="button" id="m-delete-order-btn" class="admin-btn" style="padding:7px 12px;font-size:12px;color:var(--error-text);border-color:#FECACA;background:var(--error-bg);">
            Delete Order
          </button>
        </div>
      </div>
    </form>
  `);

  overlay.querySelector('#modal-close').addEventListener('click', close);

  overlay.querySelector('#order-update-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = overlay.querySelector('#m-save-btn');
    btn.disabled = true;
    btn.textContent = 'Saving…';

    const status = overlay.querySelector('#m-status').value;
    const carrierName = overlay.querySelector('#m-carrier').value.trim() || null;
    const trackingNumber = overlay.querySelector('#m-tracking').value.trim() || null;
    let trackingUrl = overlay.querySelector('#m-tracking-url').value.trim() || null;
    const dispatchDateVal = overlay.querySelector('#m-dispatch-date')?.value;
    const dispatchedAt = dispatchDateVal ? new Date(dispatchDateVal).toISOString() : undefined;
    const deliveryFeeRaw = overlay.querySelector('#m-delivery-fee')?.value;
    const deliveryFee = deliveryFeeRaw !== '' && deliveryFeeRaw != null ? Number(deliveryFeeRaw) : 0;
    const adminNotes = overlay.querySelector('#m-notes').value.trim() || null;

    try {
      await updateOrderStatus(order.id, {
        status,
        carrierName,
        trackingNumber,
        trackingUrl,
        deliveryFee,
        ...(dispatchedAt ? { dispatchedAt } : {}),
        adminNotes,
      });
      showToast('Changes saved.');
      close();
      onUpdate();
    } catch (err) {
      showToast('Couldn’t save changes. Try again.', 'error');
      btn.disabled = false;
      btn.textContent = 'Save Order Changes';
    }
  });

  overlay.querySelector('#m-cancel-order-btn')?.addEventListener('click', async () => {
    if (!confirm(`Cancel order ${order.orderNumber}?`)) return;
    try {
      await updateOrderStatus(order.id, { status: 'cancelled' });
      showToast(`Order ${order.orderNumber} cancelled.`);
      close();
      onUpdate();
    } catch (err) {
      showToast('Failed to cancel order: ' + err.message, 'error');
    }
  });

  overlay.querySelector('#m-delete-order-btn')?.addEventListener('click', async () => {
    if (!confirm(`Permanently delete order ${order.orderNumber}? This cannot be undone.`)) return;
    try {
      await deleteOrder(order.id);
      showToast(`Order ${order.orderNumber} deleted.`);
      close();
      onUpdate();
    } catch (err) {
      showToast('Failed to delete order: ' + err.message, 'error');
    }
  });
}
