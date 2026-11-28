import {
  getFulfillment,
  assignFulfillmentStaff,
  bulkUpdateFulfillmentStatus,
  updatePackingChecklist,
  toggleOrderUrgent,
  getOrderTimeline,
  openBatchPackingSlips,
} from '../services/adminService.js';
import { getIcon } from '../utils/icons.js';

/**
 * BEAR Admin — Warehouse Fulfillment Centre Cockpit (Milestone 2)
 * Pure SVG icons only, zero external fonts.
 */
export async function renderFulfillment(container) {
  let activeTab = 'processing';
  let searchQuery = '';
  let activeStaffFilter = '';
  let activeCourierFilter = '';
  let selectedOrderIds = new Set();
  let currentData = { orders: [], tabCounts: {}, staffMembers: [] };
  let activeDrawerOrder = null;
  let isLoading = false;

  container.innerHTML = `
    <div class="fulfillment-section" style="display:flex;flex-direction:column;gap:16px;color:var(--text-main);">
      
      <!-- Top Title & Search Toolbar -->
      <div class="section-header" style="margin-bottom:0;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h1 class="section-title">Fulfilment</h1>
            <span class="badge badge-zinc">Warehouse Ops</span>
          </div>
          <p class="section-subtitle">Pick/pack checklists, staff assignment, and dispatch pipeline.</p>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="position:relative;min-width:240px;">
            <span style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--text-secondary);display:flex;align-items:center;pointer-events:none;">
              ${getIcon('search')}
            </span>
            <input 
              type="text" 
              id="fc-search-input" 
              class="admin-input"
              placeholder="Search Order #, Customer, Phone, AWB, SKU..." 
              style="padding-left:34px;"
            />
          </div>

          <button id="fc-refresh-btn" class="admin-btn">
            ${getIcon('refresh')}
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <!-- Pipeline Tabs -->
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;border-bottom:1px solid var(--border-subtle);" id="fc-tabs-container">
        <!-- Rendered dynamically -->
      </div>

      <!-- Batch Action Toolbar (Visible when 1+ rows selected) -->
      <div id="fc-batch-bar" class="card" style="display:none;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:10px 14px;border-color:var(--text-main);">
        <div style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;color:var(--text-main);">
          <span style="display:flex;">${getIcon('layers')}</span>
          <span id="fc-selected-count">0 orders selected</span>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <!-- Assign Staff -->
          <select id="fc-batch-staff-select" class="admin-select" style="width:auto;padding:6px 10px;font-size:12.5px;">
            <option value="">Assign Specialist...</option>
          </select>

          <!-- Status Transition -->
          <button id="fc-batch-processing-btn" class="admin-btn" style="padding:6px 12px;font-size:12.5px;">
            Mark Processing
          </button>
          <button id="fc-batch-ready-btn" class="admin-btn primary" style="padding:6px 12px;font-size:12.5px;">
            Mark Ready to Ship
          </button>

          <!-- Print Slips -->
          <button id="fc-batch-print-btn" class="admin-btn" style="padding:6px 12px;font-size:12.5px;">
            ${getIcon('print')}
            <span>Print Slips</span>
          </button>
        </div>
      </div>

      <!-- Main Orders Table -->
      <div class="card table-scroll" id="fc-table-card">
        <table>
          <thead>
            <tr>
              <th style="width:40px;text-align:center;">
                <input type="checkbox" id="fc-select-all-cb" style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" />
              </th>
              <th>Order / Priority</th>
              <th>Customer &amp; Location</th>
              <th>Items &amp; Packing Status</th>
              <th>Assigned Specialist</th>
              <th>Logistics / AWB</th>
              <th>Pipeline State</th>
              <th style="text-align:right;">Action</th>
            </tr>
          </thead>
          <tbody id="fc-orders-tbody">
            <!-- Rendered dynamically -->
          </tbody>
        </table>

        <!-- Empty / Loading State Container -->
        <div id="fc-state-container" style="padding:40px;text-align:center;display:none;"></div>
      </div>

    </div>

    <!-- Slide-over Order Fulfillment Drawer -->
    <div id="fc-drawer-backdrop" style="position:fixed;inset:0;background:rgba(24,24,27,0.35);backdrop-filter:blur(2px);z-index:70;display:none;">
      <div id="fc-drawer-content" style="position:absolute;right:0;top:0;bottom:0;width:100%;max-width:540px;background:var(--bg-surface);border-left:1px solid var(--border-subtle);display:flex;flex-direction:column;box-shadow:-10px 0 30px rgba(0,0,0,0.12);overflow-y:auto;">
        <!-- Drawer populated on open -->
      </div>
    </div>
  `;

  // Select DOM Elements
  const tabsContainer = container.querySelector('#fc-tabs-container');
  const searchInput = container.querySelector('#fc-search-input');
  const refreshBtn = container.querySelector('#fc-refresh-btn');
  const batchBar = container.querySelector('#fc-batch-bar');
  const selectedCountEl = container.querySelector('#fc-selected-count');
  const batchStaffSelect = container.querySelector('#fc-batch-staff-select');
  const batchProcessingBtn = container.querySelector('#fc-batch-processing-btn');
  const batchReadyBtn = container.querySelector('#fc-batch-ready-btn');
  const batchPrintBtn = container.querySelector('#fc-batch-print-btn');
  const selectAllCb = container.querySelector('#fc-select-all-cb');
  const tbody = container.querySelector('#fc-orders-tbody');
  const stateContainer = container.querySelector('#fc-state-container');
  const drawerBackdrop = container.querySelector('#fc-drawer-backdrop');
  const drawerContent = container.querySelector('#fc-drawer-content');

  function renderTabs() {
    const counts = currentData.tabCounts || {};
    const tabs = [
      { key: 'urgent', label: 'Urgent & Alerts', count: counts.urgent || 0, icon: 'alertTriangle', color: '#DC2626' },
      { key: 'processing', label: 'Processing & Pick', count: counts.processing || 0, icon: 'clock', color: '#854D0E' },
      { key: 'ready_to_ship', label: 'Ready to Ship', count: counts.ready_to_ship || 0, icon: 'checkCircle', color: '#1D4ED8' },
      { key: 'shipped', label: 'Dispatched', count: counts.shipped || 0, icon: 'shipping', color: '#166534' },
      { key: 'exceptions', label: 'Exceptions', count: counts.exceptions || 0, icon: 'alertTriangle', color: '#C2410C' },
      { key: 'all', label: 'All Orders', count: counts.all || 0, icon: 'orders', color: 'var(--text-secondary)' },
    ];

    tabsContainer.innerHTML = tabs.map((t) => {
      const isActive = activeTab === t.key;
      return `
        <button 
          class="admin-btn fc-tab-btn ${isActive ? 'primary' : ''}" 
          data-tab="${t.key}" 
          style="padding:7px 12px;font-size:12.5px;white-space:nowrap;"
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
        updateBatchBar();
        renderTabs();
        loadOrders();
      });
    });
  }

  function updateBatchBar() {
    const count = selectedOrderIds.size;
    if (count > 0) {
      batchBar.style.display = 'flex';
      selectedCountEl.textContent = `${count} order${count > 1 ? 's' : ''} selected`;
    } else {
      batchBar.style.display = 'none';
    }
  }

  function populateStaffDropdowns() {
    const staff = currentData.staffMembers || [];
    batchStaffSelect.innerHTML = `
      <option value="">Assign Specialist...</option>
      <option value="__unassign__">Unassign Specialist</option>
      ${staff.map((s) => `<option value="${s.id}">${s.full_name} (${s.role})</option>`).join('')}
    `;
  }

  async function loadOrders() {
    isLoading = true;
    tbody.innerHTML = '';
    stateContainer.style.display = 'block';
    stateContainer.innerHTML = `
      <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;">
        <span style="display: flex; animation: spin 1s linear infinite; color: var(--text-secondary);">${getIcon('refresh')}</span>
        <p style="font-size: 12px; color: var(--text-secondary); margin: 0;">Loading warehouse pipeline...</p>
      </div>
    `;

    try {
      const res = await getFulfillment({
        tab: activeTab,
        search: searchQuery,
        staffId: activeStaffFilter,
        courier: activeCourierFilter,
      });

      currentData = res || { orders: [], tabCounts: {}, staffMembers: [] };
      renderTabs();
      populateStaffDropdowns();

      const orders = currentData.orders || [];

      if (orders.length === 0) {
        stateContainer.style.display = 'block';
        stateContainer.innerHTML = `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;">
            <span style="display: flex; color: var(--text-secondary);">${getIcon('checkCircle')}</span>
            <p style="font-size: 13px; font-weight: 700; color: var(--text-main); margin: 0;">Pipeline Clear</p>
            <p style="font-size: 11px; color: var(--text-secondary); margin: 0;">No orders matching active filters in ${activeTab.replace('_', ' ')}.</p>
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
          <p style="font-size:13px;font-weight:700;color:var(--error-text);margin:0;">Failed to load fulfilment data</p>
          <p style="font-size:12px;color:var(--text-secondary);margin:0;">${err.message || 'Please check your connection and retry.'}</p>
        </div>
      `;
    } finally {
      isLoading = false;
    }
  }

  function renderOrderRows(orders) {
    tbody.innerHTML = orders.map((o) => {
      const isSelected = selectedOrderIds.has(o.id);
      const isPacked = o.packingStatus === 'packed';
      const isPartiallyPacked = o.packingStatus === 'partially_packed';

      return `
        <tr style="${isSelected ? 'background:var(--nav-active-bg);' : ''}">
          
          <!-- Select Checkbox -->
          <td style="text-align:center;">
            <input type="checkbox" class="fc-row-cb" data-id="${o.id}" ${isSelected ? 'checked' : ''} style="width:15px;height:15px;accent-color:#18181B;cursor:pointer;" />
          </td>

          <!-- Order Reference & Urgent Flag -->
          <td>
            <div style="display:flex;align-items:center;gap:6px;">
              <span style="font-weight:700;font-family:monospace;color:var(--text-main);">${o.orderNumber}</span>
              <button 
                class="fc-urgent-toggle-btn" 
                data-id="${o.id}" 
                data-urgent="${o.isUrgent}"
                title="${o.isUrgent ? 'Urgent Priority Drop (Click to remove)' : 'Mark as Urgent Drop'}" 
                style="background:transparent;border:none;cursor:pointer;display:flex;padding:2px;color:${o.isUrgent ? 'var(--error-text)' : '#A1A1AA'};"
              >
                ${getIcon(o.isUrgent ? 'flame' : 'alertTriangle')}
              </button>
            </div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">
              ${new Date(o.createdAt).toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </div>
          </td>

          <!-- Customer & Location -->
          <td>
            <div style="font-weight:600;color:var(--text-main);">${o.customerName}</div>
            <div style="font-size:12px;color:var(--text-secondary);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              ${o.shippingAddress || 'Address on file'}
            </div>
          </td>

          <!-- Items & Packing Status -->
          <td>
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
              <span style="font-size:12px;font-weight:700;color:${isPacked ? 'var(--success-text)' : isPartiallyPacked ? 'var(--pending-text)' : 'var(--text-secondary)'};">
                ${o.packedCount} / ${o.totalItems} Packed
              </span>
              <span class="badge ${isPacked ? 'badge-green' : isPartiallyPacked ? 'badge-amber' : 'badge-zinc'}">
                ${o.packingStatus.replace('_', ' ')}
              </span>
            </div>
            <div style="width:100px;height:4px;background:var(--border-subtle);border-radius:9999px;overflow:hidden;">
              <div style="width:${o.totalItems > 0 ? (o.packedCount / o.totalItems) * 100 : 0}%;height:100%;background:${isPacked ? '#16A34A' : '#D97706'};border-radius:9999px;"></div>
            </div>
          </td>

          <!-- Assigned Specialist -->
          <td>
            ${o.assignedStaffName ? `
              <div style="display:flex;align-items:center;gap:4px;color:var(--text-main);font-weight:600;">
                <span style="display:flex;color:#2563EB;">${getIcon('userCheck')}</span>
                <span>${o.assignedStaffName}</span>
              </div>
            ` : `
              <span style="color:var(--text-secondary);font-style:italic;">Unassigned</span>
            `}
          </td>

          <!-- Logistics & AWB -->
          <td>
            <div style="font-weight:600;color:var(--text-main);">${o.carrierName}</div>
            ${o.trackingNumber ? `
              <div style="font-size:11.5px;font-family:monospace;color:#1D4ED8;">${o.trackingNumber}</div>
            ` : `
              <div style="font-size:11.5px;color:var(--text-secondary);">AWB Pending</div>
            `}
          </td>

          <!-- Pipeline State -->
          <td>
            <span class="badge ${
              o.status === 'shipped'
                ? 'badge-green'
                : o.status === 'ready_to_ship'
                  ? 'badge-blue'
                  : o.status === 'exception'
                    ? 'badge-red'
                    : 'badge-zinc'
            }">
              ${o.status.replace('_', ' ')}
            </span>
          </td>

          <!-- Actions -->
          <td style="text-align:right;">
            <div style="display:inline-flex;align-items:center;gap:6px;">
              <button class="admin-btn fc-open-drawer-btn" data-id="${o.id}" style="padding:5px 10px;font-size:12px;">
                Inspect &amp; Pack
              </button>
              <button class="admin-btn fc-print-single-btn" data-id="${o.id}" title="Print Packing Slip" style="padding:5px 8px;">
                ${getIcon('print')}
              </button>
            </div>
          </td>

        </tr>
      `;
    }).join('');

    // Attach row events
    tbody.querySelectorAll('.fc-row-cb').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const id = e.target.dataset.id;
        if (e.target.checked) selectedOrderIds.add(id);
        else selectedOrderIds.delete(id);
        updateBatchBar();
      });
    });

    tbody.querySelectorAll('.fc-urgent-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const currentUrgent = btn.dataset.urgent === 'true';
        try {
          await toggleOrderUrgent(id, !currentUrgent);
          loadOrders();
        } catch (err) {
          alert('Failed to update urgency: ' + err.message);
        }
      });
    });

    tbody.querySelectorAll('.fc-open-drawer-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const order = orders.find((x) => x.id === id);
        if (order) openDrawer(order);
      });
    });

    tbody.querySelectorAll('.fc-print-single-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        openBatchPackingSlips([id]);
      });
    });
  }

  // Slide-Over Order Drawer Implementation
  async function openDrawer(order) {
    activeDrawerOrder = order;
    drawerBackdrop.style.display = 'block';

    drawerContent.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;color:var(--text-main);background:var(--bg-surface);">
        
        <!-- Drawer Header -->
        <div style="padding:16px 20px;border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;background:var(--bg-page);">
          <div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:15px;font-weight:700;font-family:monospace;color:var(--text-main);">${order.orderNumber}</span>
              <span class="badge ${order.isUrgent ? 'badge-red' : 'badge-zinc'}">
                ${order.isUrgent ? 'URGENT DROP' : 'STANDARD COURIER'}
              </span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
              Fulfilment Verification &amp; Packing
            </div>
          </div>

          <button id="fc-close-drawer-btn" class="admin-btn" style="padding:4px 8px;" aria-label="Close">
            ${getIcon('close')}
          </button>
        </div>

        <!-- Drawer Body -->
        <div style="flex:1;overflow-y:auto;padding:20px;display:flex;flex-direction:column;gap:16px;">
          
          <!-- Customer Address Summary Card -->
          <div class="card" style="padding:14px;background:var(--bg-page);">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-secondary);letter-spacing:0.4px;margin-bottom:6px;">
              Delivery Destination
            </div>
            <div style="font-size:13.5px;font-weight:700;color:var(--text-main);">${order.customerName}</div>
            <div style="font-size:12px;color:#1D4ED8;font-family:monospace;margin:2px 0;">Phone: ${order.customerPhone || 'N/A'}</div>
            <div style="font-size:12px;color:var(--text-secondary);line-height:1.4;">${order.shippingAddress}</div>
          </div>

          <!-- SKU-Level Interactive Packing Checklist -->
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--text-main);letter-spacing:0.4px;">
                Item Packing Checklist (${order.packedCount}/${order.totalItems})
              </div>
              <span style="font-size:11.5px;color:var(--text-secondary);">Check each SKU as you pack</span>
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;" id="fc-drawer-items-list">
              ${order.items.map((item) => `
                <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:var(--bg-surface);border:1px solid ${item.isPacked ? '#16A34A' : 'var(--border-subtle)'};border-radius:8px;">
                  <div style="display:flex;align-items:center;gap:10px;">
                    <input 
                      type="checkbox" 
                      class="fc-item-check-cb" 
                      data-index="${item.index}" 
                      ${item.isPacked ? 'checked' : ''} 
                      style="width:16px;height:16px;accent-color:#18181B;cursor:pointer;" 
                    />
                    <div>
                      <div style="font-size:13px;font-weight:600;color:var(--text-main);">${item.name}</div>
                      <div style="font-size:11.5px;color:var(--text-secondary);font-family:monospace;">
                        Size: <strong>${item.size || 'M'}</strong> • Colour: ${item.colour || 'Black'} • SKU: ${item.sku}
                      </div>
                    </div>
                  </div>
                  <span class="badge badge-zinc">x${item.qty}</span>
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Staff Assignment -->
          <div class="card" style="padding:14px;background:var(--bg-page);">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-secondary);letter-spacing:0.4px;margin-bottom:6px;">
              Fulfilment Specialist Assignment
            </div>
            <select id="fc-drawer-staff-select" class="admin-select">
              <option value="">Unassigned</option>
              ${(currentData.staffMembers || []).map((s) => `
                <option value="${s.id}" ${order.assignedStaffId === s.id ? 'selected' : ''}>${s.full_name} (${s.role})</option>
              `).join('')}
            </select>
          </div>

          <!-- Audit Timeline Feed -->
          <div>
            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--text-main);letter-spacing:0.4px;margin-bottom:8px;display:flex;align-items:center;gap:6px;">
              ${getIcon('history')}
              <span>Order Fulfilment Timeline</span>
            </div>
            <div id="fc-drawer-timeline-container" style="display:flex;flex-direction:column;gap:8px;">
              <p style="font-size:12px;color:var(--text-secondary);">Loading audit events...</p>
            </div>
          </div>

        </div>

        <!-- Drawer Footer Controls -->
        <div style="padding:14px 20px;border-top:1px solid var(--border-subtle);background:var(--bg-page);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <button id="fc-drawer-print-btn" class="admin-btn">
            ${getIcon('print')}
            <span>Print Slip</span>
          </button>

          <div style="display:flex;align-items:center;gap:8px;">
            <button id="fc-drawer-ready-btn" class="admin-btn">
              Ready to Ship
            </button>
            <button id="fc-drawer-ship-btn" class="admin-btn primary">
              Dispatch &amp; AWB
            </button>
          </div>
        </div>

      </div>
    `;

    // Drawer Event Bindings
    drawerContent.querySelector('#fc-close-drawer-btn').addEventListener('click', closeDrawer);
    
    // Checklist Toggles
    drawerContent.querySelectorAll('.fc-item-check-cb').forEach((cb) => {
      cb.addEventListener('change', async (e) => {
        const itemIdx = Number(e.target.dataset.index);
        const isPacked = e.target.checked;
        try {
          const res = await updatePackingChecklist(order.id, itemIdx, isPacked);
          if (res?.success) {
            order.packingStatus = res.data.packingStatus;
            order.packedCount = res.data.packedCount;
            // Reload timeline
            loadTimeline(order.id);
          }
        } catch (err) {
          alert('Failed to update packing state: ' + err.message);
        }
      });
    });

    // Staff change
    drawerContent.querySelector('#fc-drawer-staff-select').addEventListener('change', async (e) => {
      const newStaffId = e.target.value;
      try {
        await assignFulfillmentStaff([order.id], newStaffId || null);
        loadTimeline(order.id);
      } catch (err) {
        alert('Failed to assign staff: ' + err.message);
      }
    });

    // Print slip
    drawerContent.querySelector('#fc-drawer-print-btn').addEventListener('click', () => {
      openBatchPackingSlips([order.id]);
    });

    // Ready to ship
    drawerContent.querySelector('#fc-drawer-ready-btn').addEventListener('click', async () => {
      try {
        await bulkUpdateFulfillmentStatus([order.id], 'ready_to_ship');
        closeDrawer();
        loadOrders();
      } catch (err) {
        alert('Failed to update status: ' + err.message);
      }
    });

    // Dispatch & AWB
    drawerContent.querySelector('#fc-drawer-ship-btn').addEventListener('click', async () => {
      const awb = prompt('Enter Courier AWB / Tracking Reference Number:', order.trackingNumber || '');
      if (awb === null) return;
      const carrier = prompt('Enter Courier Partner Name (e.g. DTDC):', order.carrierName || 'DTDC');
      try {
        await bulkUpdateFulfillmentStatus([order.id], 'shipped', {
          carrierName: (carrier || '').trim() || 'DTDC',
          trackingNumber: awb.trim() || undefined,
        });
        closeDrawer();
        loadOrders();
      } catch (err) {
        alert('Failed to mark shipped: ' + err.message);
      }
    });

    // Load initial timeline
    loadTimeline(order.id);
  }

  async function loadTimeline(orderId) {
    const timelineContainer = drawerContent.querySelector('#fc-drawer-timeline-container');
    if (!timelineContainer) return;
    try {
      const events = await getOrderTimeline(orderId);
      if (!events || events.length === 0) {
        timelineContainer.innerHTML = `<p style="font-size: 11px; color: var(--text-secondary);">No fulfillment events recorded yet.</p>`;
        return;
      }
      timelineContainer.innerHTML = events.map((ev) => `
        <div style="padding:10px 12px;background:var(--bg-page);border:1px solid var(--border-subtle);border-radius:8px;font-size:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;">
            <span style="font-weight:600;color:var(--text-main);">${ev.notes || ev.action}</span>
            <span style="font-size:11px;color:var(--text-secondary);font-family:monospace;">${new Date(ev.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div style="color:var(--text-secondary);font-size:11px;">
            By: <span style="color:var(--text-main);">${ev.actor_name || 'System'}</span>
          </div>
        </div>
      `).join('');
    } catch {}
  }

  function closeDrawer() {
    drawerBackdrop.style.display = 'none';
    activeDrawerOrder = null;
    loadOrders();
  }

  drawerBackdrop.addEventListener('click', (e) => {
    if (e.target === drawerBackdrop) closeDrawer();
  });

  // Batch actions
  selectAllCb.addEventListener('change', (e) => {
    const isChecked = e.target.checked;
    const orders = currentData.orders || [];
    if (isChecked) {
      orders.forEach((o) => selectedOrderIds.add(o.id));
    } else {
      selectedOrderIds.clear();
    }
    renderOrderRows(orders);
    updateBatchBar();
  });

  batchStaffSelect.addEventListener('change', async (e) => {
    const val = e.target.value;
    if (!val) return;
    const staffId = val === '__unassign__' ? null : val;
    try {
      await assignFulfillmentStaff(Array.from(selectedOrderIds), staffId);
      selectedOrderIds.clear();
      updateBatchBar();
      loadOrders();
    } catch (err) {
      alert('Failed to assign staff in bulk: ' + err.message);
    }
  });

  batchProcessingBtn.addEventListener('click', async () => {
    try {
      await bulkUpdateFulfillmentStatus(Array.from(selectedOrderIds), 'processing');
      selectedOrderIds.clear();
      updateBatchBar();
      loadOrders();
    } catch (err) {
      alert('Failed to update status: ' + err.message);
    }
  });

  batchReadyBtn.addEventListener('click', async () => {
    try {
      await bulkUpdateFulfillmentStatus(Array.from(selectedOrderIds), 'ready_to_ship');
      selectedOrderIds.clear();
      updateBatchBar();
      loadOrders();
    } catch (err) {
      alert('Failed to update status: ' + err.message);
    }
  });

  batchPrintBtn.addEventListener('click', () => {
    openBatchPackingSlips(Array.from(selectedOrderIds));
  });

  // Search input debounce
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

  // Initial load
  renderTabs();
  loadOrders();
}

