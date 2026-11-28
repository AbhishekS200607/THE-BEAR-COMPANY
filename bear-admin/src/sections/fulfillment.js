import {
  getFulfillment,
  bulkUpdateFulfillmentStatus,
  updatePackingChecklist,
  getOrderTimeline,
  openBatchPackingSlips,
  updateOrderStatus,
  deleteOrder,
} from '../services/adminService.js';
import { showToast } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderFulfillment(container) {
  let activeTab = 'to_pack';
  let searchQuery = '';
  let selectedOrderIds = new Set();
  let currentData = { orders: [], tabCounts: {} };

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">

      <!-- Header & Controls -->
      <div style="display:flex;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;gap:12px;">
        <div>
          <h2 style="font-size:20px;font-weight:700;color:var(--text-main);margin:0;">Fulfilment</h2>
          <p style="font-size:13px;color:var(--text-secondary);margin-top:2px;">
            Pack confirmed orders and dispatch parcels with courier details.
          </p>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="position:relative;">
            <span style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-secondary);display:flex;">
              ${getIcon('search')}
            </span>
            <input
              type="text"
              id="fc-search-input"
              class="admin-input"
              placeholder="Search order #, customer, phone, AWB or SKU..."
              style="padding-left:32px;width:270px;font-size:13px;"
            />
          </div>

          <button id="fc-refresh-btn" class="admin-btn" title="Refresh queue" style="padding:7px 10px;">
            ${getIcon('refresh')}
          </button>

          <!-- More actions menu (holds batch printing until needed) -->
          <div style="position:relative;">
            <button id="fc-more-actions-btn" class="admin-btn" style="padding:7px 12px;font-size:12.5px;">
              <span>More actions</span>
            </button>
            <div
              id="fc-more-actions-menu"
              style="display:none;position:absolute;right:0;top:calc(100% + 6px);min-width:220px;background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.12);padding:6px;z-index:40;"
            >
              <button
                id="fc-batch-print-menu-btn"
                class="admin-btn"
                style="width:100%;justify-content:flex-start;border:none;background:transparent;padding:8px 10px;font-size:12.5px;"
              >
                ${getIcon('print')}
                <span id="fc-batch-print-label">Batch Print Packing Slips</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Three-stage Tabs: To Pack -> Ready to Ship -> Shipped -->
      <div id="fc-tabs-container" style="display:flex;align-items:center;gap:8px;overflow-x:auto;padding-bottom:4px;">
        <!-- Rendered dynamically -->
      </div>

      <!-- Orders Table -->
      <div class="card" id="fc-table-card" style="overflow-x:auto;">
        <table class="admin-table" style="font-size:13px;">
          <thead>
            <tr>
              <th style="width:40px;text-align:center;">
                <input type="checkbox" id="fc-select-all-cb" title="Select all visible orders for batch slip printing" style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" />
              </th>
              <th>Order</th>
              <th>Customer &amp; Address</th>
              <th>Checklist</th>
              <th>Courier / Tracking</th>
              <th style="text-align:right;">Action</th>
            </tr>
          </thead>
          <tbody id="fc-orders-tbody">
            <!-- Rendered dynamically -->
          </tbody>
        </table>

        <div id="fc-state-container" style="padding:40px;text-align:center;display:none;"></div>
      </div>

    </div>

    <!-- Slide-over Order Details Drawer -->
    <div id="fc-drawer-backdrop" style="position:fixed;inset:0;background:rgba(24,24,27,0.35);backdrop-filter:blur(2px);z-index:70;display:none;">
      <div id="fc-drawer-content" style="position:absolute;right:0;top:0;bottom:0;width:100%;max-width:560px;background:var(--bg-surface);border-left:1px solid var(--border-subtle);display:flex;flex-direction:column;box-shadow:-10px 0 30px rgba(0,0,0,0.12);overflow-y:auto;">
        <!-- Drawer populated on open -->
      </div>
    </div>
  `;

  const tabsContainer = container.querySelector('#fc-tabs-container');
  const searchInput = container.querySelector('#fc-search-input');
  const refreshBtn = container.querySelector('#fc-refresh-btn');
  const moreActionsBtn = container.querySelector('#fc-more-actions-btn');
  const moreActionsMenu = container.querySelector('#fc-more-actions-menu');
  const batchPrintMenuBtn = container.querySelector('#fc-batch-print-menu-btn');
  const batchPrintLabel = container.querySelector('#fc-batch-print-label');
  const selectAllCb = container.querySelector('#fc-select-all-cb');
  const tbody = container.querySelector('#fc-orders-tbody');
  const stateContainer = container.querySelector('#fc-state-container');
  const drawerBackdrop = container.querySelector('#fc-drawer-backdrop');
  const drawerContent = container.querySelector('#fc-drawer-content');

  function updateMoreActionsLabel() {
    const count = selectedOrderIds.size;
    batchPrintLabel.textContent = count > 0
      ? `Batch Print Packing Slips (${count})`
      : 'Batch Print Packing Slips (Visible)';
  }

  function renderTabs() {
    const counts = currentData.tabCounts || {};
    const tabs = [
      { key: 'to_pack', label: 'To Pack', count: counts.to_pack ?? counts.processing ?? 0, icon: 'clock', color: '#854D0E' },
      { key: 'ready_to_ship', label: 'Ready to Ship', count: counts.ready_to_ship || 0, icon: 'checkCircle', color: '#1D4ED8' },
      { key: 'shipped', label: 'Shipped', count: counts.shipped || 0, icon: 'shipping', color: '#166534' },
    ];

    tabsContainer.innerHTML = tabs.map((t) => {
      const isActive = activeTab === t.key;
      return `
        <button
          class="admin-btn fc-tab-btn ${isActive ? 'primary' : ''}"
          data-tab="${t.key}"
          style="padding:7px 14px;font-size:13px;white-space:nowrap;"
        >
          <span style="display:flex;color:${isActive ? '#fff' : t.color};">${getIcon(t.icon)}</span>
          <span>${t.label}</span>
          <span style="font-size:11px;padding:1px 7px;border-radius:9999px;font-weight:700;${
            isActive ? 'background:rgba(255,255,255,0.2);color:#fff;' : 'background:#F4F4F5;color:var(--text-secondary);'
          }">${t.count}</span>
        </button>
      `;
    }).join('');

    tabsContainer.querySelectorAll('.fc-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        selectedOrderIds.clear();
        selectAllCb.checked = false;
        updateMoreActionsLabel();
        renderTabs();
        loadOrders();
      });
    });
  }

  async function loadOrders() {
    tbody.innerHTML = '';
    stateContainer.style.display = 'block';
    stateContainer.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
        <span style="display:flex;animation:spin 1s linear infinite;color:var(--text-secondary);">${getIcon('refresh')}</span>
        <p style="font-size:12px;color:var(--text-secondary);margin:0;">Loading orders...</p>
      </div>
    `;

    try {
      const res = await getFulfillment({
        tab: activeTab,
        search: searchQuery,
      });

      currentData = res || { orders: [], tabCounts: {} };
      renderTabs();

      const orders = currentData.orders || [];

      if (orders.length === 0) {
        stateContainer.style.display = 'block';
        stateContainer.innerHTML = `
          <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
            <span style="display:flex;color:var(--text-secondary);">${getIcon('checkCircle')}</span>
            <p style="font-size:13px;font-weight:700;color:var(--text-main);margin:0;">Queue Clear</p>
            <p style="font-size:12px;color:var(--text-secondary);margin:0;">No orders in ${activeTab.replace(/_/g, ' ')}.</p>
          </div>
        `;
        return;
      }

      stateContainer.style.display = 'none';
      renderOrderRows(orders);
    } catch (err) {
      stateContainer.style.display = 'block';
      stateContainer.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
          <span style="display:flex;color:var(--error-text);">${getIcon('alertTriangle')}</span>
          <p style="font-size:13px;font-weight:700;color:var(--error-text);margin:0;">Failed to load fulfilment queue</p>
          <p style="font-size:12px;color:var(--text-secondary);margin:0;">${escapeHtml(err.message || 'Please check your connection and retry.')}</p>
        </div>
      `;
    }
  }

  function renderOrderRows(orders) {
    tbody.innerHTML = orders.map((o) => {
      const isSelected = selectedOrderIds.has(o.id);
      const isPacked = o.packingStatus === 'packed';
      const isPartiallyPacked = o.packingStatus === 'partially_packed';
      const nextActionLabel =
        activeTab === 'to_pack'
          ? 'Pack Order'
          : activeTab === 'ready_to_ship'
            ? 'Dispatch'
            : 'View Details';

      return `
        <tr style="${isSelected ? 'background:var(--nav-active-bg);' : ''}">
          <td style="text-align:center;">
            <input type="checkbox" class="fc-row-cb" data-id="${o.id}" ${isSelected ? 'checked' : ''} style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" />
          </td>

          <td>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-weight:700;font-family:monospace;color:var(--text-main);">${escapeHtml(o.orderNumber)}</span>
              <span class="badge badge-zinc">${escapeHtml(o.brand || 'BEAR')}</span>
              ${o.isPreorder ? `<span class="badge badge-amber">Preorder</span>` : ''}
            </div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">
              ${new Date(o.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </div>
          </td>

          <td>
            <div style="font-weight:600;color:var(--text-main);">${escapeHtml(o.customerName)}</div>
            <div style="font-size:12px;color:var(--text-secondary);max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              ${escapeHtml(o.shippingAddress || 'Address on file')}
            </div>
          </td>

          <td>
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
              <span style="font-size:12px;font-weight:700;color:${isPacked ? 'var(--success-text)' : isPartiallyPacked ? 'var(--pending-text)' : 'var(--text-secondary)'};">
                ${o.packedCount} / ${o.totalItems} Packed
              </span>
            </div>
            <div style="width:110px;height:4px;background:var(--border-subtle);border-radius:9999px;overflow:hidden;">
              <div style="width:${o.totalItems > 0 ? (o.packedCount / o.totalItems) * 100 : 0}%;height:100%;background:${isPacked ? '#16A34A' : '#D97706'};border-radius:9999px;"></div>
            </div>
          </td>

          <td>
            ${o.carrierName ? `
              <div style="font-weight:600;color:var(--text-main);">${escapeHtml(o.carrierName)}</div>
            ` : `
              <div style="font-size:12px;color:var(--text-secondary);">Not assigned</div>
            `}
            ${o.trackingNumber ? `
              <div style="font-size:11.5px;font-family:monospace;color:#1D4ED8;">${escapeHtml(o.trackingNumber)}</div>
            ` : ''}
          </td>

          <td style="text-align:right;">
            <button class="admin-btn primary fc-open-drawer-btn" data-id="${o.id}" style="padding:6px 12px;font-size:12px;">
              ${nextActionLabel}
            </button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.fc-row-cb').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const id = e.target.dataset.id;
        if (e.target.checked) selectedOrderIds.add(id);
        else selectedOrderIds.delete(id);
        updateMoreActionsLabel();
      });
    });

    tbody.querySelectorAll('.fc-open-drawer-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const order = orders.find((x) => x.id === btn.dataset.id);
        if (order) openDrawer(order);
      });
    });
  }

  async function openDrawer(order) {
    drawerBackdrop.style.display = 'block';
    const isAlreadyShipped = order.status === 'shipped';

    drawerContent.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;color:var(--text-main);background:var(--bg-surface);">

        <!-- Drawer Header -->
        <div style="padding:16px 20px;border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;background:var(--bg-page);">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:16px;font-weight:700;font-family:monospace;color:var(--text-main);">${escapeHtml(order.orderNumber)}</span>
              <span class="badge badge-zinc">${escapeHtml(order.brand || 'BEAR')}</span>
              ${order.isPreorder ? `<span class="badge badge-amber">Preorder</span>` : ''}
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
              Confirmed ${new Date(order.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </div>
          </div>

          <button id="fc-close-drawer-btn" class="admin-btn" style="padding:4px 8px;" aria-label="Close">
            ${getIcon('close')}
          </button>
        </div>

        <!-- Drawer Body -->
        <div style="flex:1;overflow-y:auto;padding:20px;display:flex;flex-direction:column;gap:16px;">

          <!-- Delivery Address -->
          <div class="card" style="padding:14px;background:var(--bg-page);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <span style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-secondary);letter-spacing:0.4px;">
                Delivery Address
              </span>
              <button id="fc-drawer-print-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;">
                ${getIcon('print')}
                <span>Print Slip</span>
              </button>
            </div>
            <div style="font-size:14px;font-weight:700;color:var(--text-main);">${escapeHtml(order.customerName)}</div>
            ${order.customerPhone ? `<div style="font-size:12px;color:#1D4ED8;font-family:monospace;margin:2px 0;">${escapeHtml(order.customerPhone)}</div>` : ''}
            <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;margin-top:2px;">${escapeHtml(order.shippingAddress)}</div>
          </div>

          <!-- Pick & Pack Checklist -->
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <div id="fc-checklist-heading" style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--text-main);letter-spacing:0.4px;">
                Pick &amp; Pack Checklist (${order.packedCount}/${order.totalItems})
              </div>
              <span style="font-size:11.5px;color:var(--text-secondary);">Tick each line as it’s packed</span>
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;" id="fc-drawer-items-list">
              ${order.items.map((item) => `
                <label
                  class="fc-checklist-row"
                  data-index="${item.index}"
                  style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;background:var(--bg-surface);border:1px solid ${item.isPacked ? '#16A34A' : 'var(--border-subtle)'};border-radius:8px;cursor:pointer;"
                >
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                    <input
                      type="checkbox"
                      class="fc-item-check-cb"
                      data-index="${item.index}"
                      ${item.isPacked ? 'checked' : ''}
                      style="width:17px;height:17px;accent-color:#18181B;cursor:pointer;flex-shrink:0;"
                    />
                    ${item.imageUrl ? `
                      <img
                        src="${escapeHtml(item.imageUrl)}"
                        alt="${escapeHtml(item.name)}"
                        style="width:46px;height:46px;object-fit:cover;border-radius:6px;border:1px solid var(--border-subtle);flex-shrink:0;"
                      />
                    ` : `
                      <div style="width:46px;height:46px;border-radius:6px;border:1px solid var(--border-subtle);background:var(--bg-page);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:var(--text-secondary);flex-shrink:0;">
                        ${escapeHtml(order.brand || 'BEAR')}
                      </div>
                    `}
                    <div style="min-width:0;">
                      <div style="font-size:13px;font-weight:600;color:var(--text-main);">${escapeHtml(item.name)}</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
                        ${escapeHtml(item.colour || '—')} / <strong>${escapeHtml(item.size || '—')}</strong>
                      </div>
                      <div style="font-size:11px;color:var(--text-secondary);font-family:monospace;margin-top:1px;">
                        SKU: ${escapeHtml(item.sku)}
                      </div>
                    </div>
                  </div>
                  <span class="badge badge-zinc" style="font-size:12px;font-weight:700;flex-shrink:0;">Qty ${item.qty}</span>
                </label>
              `).join('')}
            </div>
          </div>

          <!-- Courier & Dispatch Details -->
          <div class="card" style="padding:14px;background:var(--bg-page);display:flex;flex-direction:column;gap:10px;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-secondary);letter-spacing:0.4px;">
              Courier &amp; Dispatch
            </div>

            <div>
              <label for="fc-courier-input" style="display:block;font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">Courier Partner *</label>
              <input
                id="fc-courier-input"
                type="text"
                list="fc-courier-datalist"
                class="admin-input"
                placeholder="e.g. DTDC"
                value="${escapeHtml(order.carrierName || '')}"
                ${isAlreadyShipped ? 'disabled' : ''}
              />
              <datalist id="fc-courier-datalist">
                <option value="DTDC"></option>
                <option value="India Post"></option>
                <option value="Delhivery"></option>
                <option value="BlueDart"></option>
                <option value="Shadowfax"></option>
              </datalist>
            </div>

            <div>
              <label for="fc-awb-input" style="display:block;font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">Consignment Number *</label>
              <input
                id="fc-awb-input"
                type="text"
                class="admin-input"
                placeholder="e.g. D12345678"
                value="${escapeHtml(order.trackingNumber || '')}"
                ${isAlreadyShipped ? 'disabled' : ''}
              />
            </div>

            <div>
              <label for="fc-tracking-url-input" style="display:block;font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">Tracking Link (Optional)</label>
              <input
                id="fc-tracking-url-input"
                type="url"
                class="admin-input"
                placeholder="https://..."
                value="${escapeHtml(order.trackingUrl || '')}"
                ${isAlreadyShipped ? 'disabled' : ''}
              />
            </div>

            <div>
              <label for="fc-delivery-fee-input" style="display:block;font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">Delivery Charge (₹, Optional)</label>
              <div style="display:flex;gap:8px;align-items:center;">
                <input
                  id="fc-delivery-fee-input"
                  type="number"
                  min="0"
                  step="1"
                  class="admin-input"
                  placeholder="e.g. 60"
                  value="${order.deliveryFee != null && order.deliveryFee > 0 ? order.deliveryFee : ''}"
                  style="flex:1;"
                />
                <button id="fc-save-delivery-btn" type="button" class="admin-btn" style="padding:7px 12px;font-size:12px;">
                  Save
                </button>
              </div>
            </div>

            <p id="fc-dispatch-error" style="display:none;font-size:12px;color:var(--error-text);margin:0;"></p>
          </div>

          <!-- Order Timeline -->
          <div>
            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--text-main);letter-spacing:0.4px;margin-bottom:8px;display:flex;align-items:center;gap:6px;">
              ${getIcon('history')}
              <span>Order Timeline</span>
            </div>
            <div id="fc-drawer-timeline-container" style="display:flex;flex-direction:column;gap:8px;">
              <p style="font-size:12px;color:var(--text-secondary);">Loading timeline...</p>
            </div>
          </div>

        </div>

        <!-- Drawer Footer Controls -->
        <div style="padding:14px 20px;border-top:1px solid var(--border-subtle);background:var(--bg-page);display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <button id="fc-drawer-print-footer-btn" class="admin-btn">
              ${getIcon('print')}
              <span>Print Slip</span>
            </button>

            <div style="display:flex;align-items:center;gap:8px;">
              ${order.status === 'confirmed' || order.status === 'processing' ? `
                <button id="fc-drawer-ready-btn" class="admin-btn">
                  Mark Ready to Ship
                </button>
              ` : ''}
              ${!isAlreadyShipped ? `
                <button id="fc-drawer-ship-btn" class="admin-btn primary">
                  Mark Shipped
                </button>
              ` : `
                <span class="badge badge-green" style="padding:6px 10px;">Shipped</span>
              `}
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border-subtle);">
            ${order.status !== 'cancelled' && order.status !== 'delivered' ? `
              <button id="fc-drawer-cancel-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;color:var(--error-text);border-color:#FECACA;">
                Cancel Order
              </button>
            ` : ''}
            <button id="fc-drawer-delete-btn" class="admin-btn" style="padding:5px 10px;font-size:12px;color:var(--error-text);border-color:#FECACA;background:var(--error-bg);">
              Delete Order
            </button>
          </div>
        </div>

      </div>
    `;

    drawerContent.querySelector('#fc-close-drawer-btn').addEventListener('click', closeDrawer);

    // Checklist toggles
    drawerContent.querySelectorAll('.fc-item-check-cb').forEach((cb) => {
      cb.addEventListener('change', async (e) => {
        const itemIdx = Number(e.target.dataset.index);
        const isPacked = e.target.checked;
        const row = e.target.closest('.fc-checklist-row');
        try {
          const res = await updatePackingChecklist(order.id, itemIdx, isPacked);
          if (res?.success) {
            order.packingStatus = res.data.packingStatus;
            order.packedCount = res.data.packedCount;
            if (row) {
              row.style.borderColor = isPacked ? '#16A34A' : 'var(--border-subtle)';
            }
            const heading = drawerContent.querySelector('#fc-checklist-heading');
            if (heading) {
              heading.textContent = `Pick & Pack Checklist (${order.packedCount}/${order.totalItems})`;
            }
            loadTimeline(order.id);
          }
        } catch (err) {
          e.target.checked = !isPacked;
          showToast('Failed to update packing checklist: ' + err.message, true);
        }
      });
    });

    // Save optional delivery charge helper
    async function saveDeliveryFeeIfChanged(showNotification = false) {
      const raw = drawerContent.querySelector('#fc-delivery-fee-input')?.value;
      const fee = raw !== '' && raw != null ? Math.max(0, Number(raw)) : 0;
      const prevFee = order.deliveryFee != null ? Number(order.deliveryFee) : 0;
      if (fee === prevFee) return;
      await updateOrderStatus(order.id, { status: order.status, deliveryFee: fee });
      order.deliveryFee = fee;
      if (showNotification) {
        showToast(fee > 0 ? `Delivery charge ₹${fee} saved.` : 'Delivery charge cleared.');
      }
    }

    drawerContent.querySelector('#fc-save-delivery-btn')?.addEventListener('click', async () => {
      try {
        await saveDeliveryFeeIfChanged(true);
      } catch (err) {
        showToast('Failed to save delivery charge: ' + err.message, true);
      }
    });

    // Single-order Print Slip (auto-saves any entered delivery charge first, and passes it to slip renderer)
    const printSingle = async () => {
      const raw = drawerContent.querySelector('#fc-delivery-fee-input')?.value;
      const fee = raw !== '' && raw != null ? Math.max(0, Number(raw)) : undefined;
      try {
        await saveDeliveryFeeIfChanged(false);
      } catch {
        // Even if DB constraint blocks persisting delivery_fee_paise yet, still pass it to the slip
      }
      openBatchPackingSlips([order.id], fee !== undefined ? { deliveryFee: fee } : {});
    };
    drawerContent.querySelector('#fc-drawer-print-btn')?.addEventListener('click', printSingle);
    drawerContent.querySelector('#fc-drawer-print-footer-btn')?.addEventListener('click', printSingle);

    // Ready to Ship
    drawerContent.querySelector('#fc-drawer-ready-btn')?.addEventListener('click', async () => {
      try {
        await bulkUpdateFulfillmentStatus([order.id], 'ready_to_ship');
        showToast(`${order.orderNumber} moved to Ready to Ship.`);
        closeDrawer();
      } catch (err) {
        showToast('Failed to update status: ' + err.message, true);
      }
    });

    // Mark Shipped (requires courier + consignment number)
    drawerContent.querySelector('#fc-drawer-ship-btn')?.addEventListener('click', async () => {
      const courier = (drawerContent.querySelector('#fc-courier-input')?.value || '').trim();
      const awb = (drawerContent.querySelector('#fc-awb-input')?.value || '').trim();
      const trackingUrl = (drawerContent.querySelector('#fc-tracking-url-input')?.value || '').trim();
      const errEl = drawerContent.querySelector('#fc-dispatch-error');

      if (!courier || !awb) {
        if (errEl) {
          errEl.textContent = 'Enter both the courier partner and consignment number before marking Shipped.';
          errEl.style.display = 'block';
        }
        return;
      }

      if (errEl) errEl.style.display = 'none';

      try {
        await bulkUpdateFulfillmentStatus([order.id], 'shipped', {
          carrierName: courier,
          trackingNumber: awb,
          trackingUrl: trackingUrl || undefined,
        });
        showToast(`${order.orderNumber} marked Shipped via ${courier}.`);
        closeDrawer();
      } catch (err) {
        showToast('Failed to mark shipped: ' + err.message, true);
      }
    });

    // Cancel Order
    drawerContent.querySelector('#fc-drawer-cancel-btn')?.addEventListener('click', async () => {
      if (!confirm(`Cancel order ${order.orderNumber}?`)) return;
      try {
        await updateOrderStatus(order.id, { status: 'cancelled' });
        showToast(`${order.orderNumber} cancelled.`);
        closeDrawer();
      } catch (err) {
        showToast('Failed to cancel order: ' + err.message, true);
      }
    });

    // Delete Order
    drawerContent.querySelector('#fc-drawer-delete-btn')?.addEventListener('click', async () => {
      if (!confirm(`Permanently delete order ${order.orderNumber}? This cannot be undone.`)) return;
      try {
        await deleteOrder(order.id);
        showToast(`${order.orderNumber} deleted.`);
        closeDrawer();
      } catch (err) {
        showToast('Failed to delete order: ' + err.message, true);
      }
    });

    loadTimeline(order.id);
  }

  async function loadTimeline(orderId) {
    const timelineContainer = drawerContent.querySelector('#fc-drawer-timeline-container');
    if (!timelineContainer) return;
    try {
      const events = await getOrderTimeline(orderId);
      if (!events || events.length === 0) {
        timelineContainer.innerHTML = `<p style="font-size:12px;color:var(--text-secondary);">No events recorded yet.</p>`;
        return;
      }
      timelineContainer.innerHTML = events.map((ev) => `
        <div style="padding:10px 12px;background:var(--bg-page);border:1px solid var(--border-subtle);border-radius:8px;font-size:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:2px;">
            <span style="font-weight:600;color:var(--text-main);">${escapeHtml(ev.notes || ev.action)}</span>
            <span style="font-size:11px;color:var(--text-secondary);font-family:monospace;white-space:nowrap;">
              ${new Date(ev.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
          <div style="color:var(--text-secondary);font-size:11px;">
            By: <span style="color:var(--text-main);">${escapeHtml(ev.actor_name || 'System')}</span>
          </div>
        </div>
      `).join('');
    } catch {}
  }

  function closeDrawer() {
    drawerBackdrop.style.display = 'none';
    loadOrders();
  }

  drawerBackdrop.addEventListener('click', (e) => {
    if (e.target === drawerBackdrop) closeDrawer();
  });

  // Select all visible rows (for optional batch slip printing)
  selectAllCb.addEventListener('change', (e) => {
    const isChecked = e.target.checked;
    const orders = currentData.orders || [];
    if (isChecked) {
      orders.forEach((o) => selectedOrderIds.add(o.id));
    } else {
      selectedOrderIds.clear();
    }
    renderOrderRows(orders);
    updateMoreActionsLabel();
  });

  // More actions dropdown toggle & Batch Print
  moreActionsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = moreActionsMenu.style.display === 'block';
    moreActionsMenu.style.display = isOpen ? 'none' : 'block';
  });

  document.addEventListener('click', (e) => {
    if (!moreActionsBtn.contains(e.target) && !moreActionsMenu.contains(e.target)) {
      moreActionsMenu.style.display = 'none';
    }
  });

  batchPrintMenuBtn.addEventListener('click', () => {
    moreActionsMenu.style.display = 'none';
    const ids = selectedOrderIds.size > 0
      ? Array.from(selectedOrderIds)
      : (currentData.orders || []).map((o) => o.id);
    if (ids.length === 0) {
      showToast('No orders to print in the current view.', true);
      return;
    }
    openBatchPackingSlips(ids);
  });

  // Search debounce
  let searchTimer = null;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQuery = e.target.value;
      loadOrders();
    }, 300);
  });

  refreshBtn.addEventListener('click', () => {
    loadOrders();
  });

  renderTabs();
  updateMoreActionsLabel();
  loadOrders();
}
