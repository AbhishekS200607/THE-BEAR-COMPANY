import { getOrders, updateOrderStatus } from '../services/adminService.js';
import { statusBadge, openModal, showToast, spinner } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

export async function renderShipping(container) {
  container.innerHTML = spinner();
  const { orders, _error } = await getOrders('all');

  if (_error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <span style="font-size:32px;color:var(--error-text);margin-bottom:12px;display:inline-block;">${getIcon('shipping')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load this list.</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${_error}</p>
        <button id="ship-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#ship-retry-btn')?.addEventListener('click', () => renderShipping(container));
    return;
  }

  const dispatchableOrders = (orders || []).filter(o => ['confirmed', 'processing', 'shipped'].includes(o.status));

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title">Shipping</h1>
        <p class="section-subtitle">Assign courier partner, consignment number, tracking link, and dispatch date</p>
      </div>
    </div>

    <!-- Shipping Notes & Business Location -->
    <div class="card" style="padding:16px;margin-bottom:20px;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;">
      <div>
        <span style="color:var(--text-main);display:inline-flex;">${getIcon('shipping')}</span>
        <p style="font-size:13px;font-weight:700;color:var(--text-main);margin-top:4px;">Standard Courier</p>
        <p style="font-size:12.5px;color:var(--text-secondary);">We ship via standard couriers such as DTDC. Postal lookup helps verify address details. Confirm courier availability separately.</p>
      </div>
      <div>
        <span style="color:var(--text-main);display:inline-flex;">${getIcon('mapPin')}</span>
        <p style="font-size:13px;font-weight:700;color:var(--text-main);margin-top:4px;">Business Location</p>
        <p style="font-size:12.5px;color:var(--text-secondary);">Ambalapuzha, Alappuzha, Kerala, India — 688561</p>
      </div>
      <div>
        <span style="color:var(--text-main);display:inline-flex;">${getIcon('clock')}</span>
        <p style="font-size:13px;font-weight:700;color:var(--text-main);margin-top:4px;">WhatsApp Confirmation</p>
        <p style="font-size:12.5px;color:var(--text-secondary);">Delivery availability, charges, and estimated timing are confirmed on WhatsApp.</p>
      </div>
    </div>

    <div class="card table-scroll">
      <table>
        <thead><tr>
          <th>Order</th>
          <th>Customer &amp; Address</th>
          <th>Status</th>
          <th>Courier</th>
          <th>Consignment #</th>
          <th>Dispatch Date</th>
          <th>Tracking URL</th>
          <th>Action</th>
        </tr></thead>
        <tbody>
          ${dispatchableOrders.length === 0 ? `
            <tr><td colspan="8" style="text-align:center;color:var(--text-secondary);padding:32px;">No orders ready for dispatch.</td></tr>
          ` : dispatchableOrders.map(o => `
            <tr>
              <td>
                <p style="font-family:monospace;font-weight:600;color:var(--text-main);">${o.orderNumber}</p>
                <p style="font-size:12px;color:var(--text-secondary);">${new Date(o.createdAt).toLocaleDateString('en-IN')}</p>
              </td>
              <td>
                <p style="color:var(--text-main);font-weight:600;">${o.customerName}</p>
                <p style="font-size:12px;color:var(--text-secondary);">${o.shippingAddress || 'Address not recorded'}</p>
              </td>
              <td>${statusBadge(o.status)}</td>
              <td>
                ${o.carrierName
                  ? `<span class="badge badge-green">${o.carrierName}</span>`
                  : `<span class="badge badge-zinc">Not assigned</span>`}
              </td>
              <td style="font-family:monospace;font-size:13px;color:var(--text-main);">
                ${o.trackingNumber || '—'}
              </td>
              <td style="font-size:13px;color:var(--text-secondary);">
                ${o.dispatchedAt ? new Date(o.dispatchedAt).toLocaleDateString('en-IN') : '—'}
              </td>
              <td>
                ${o.trackingUrl ? `
                  <a href="${o.trackingUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--text-main);font-size:12.5px;text-decoration:underline;">Open Link</a>
                ` : '<span style="color:var(--text-secondary);font-size:12px;">—</span>'}
              </td>
              <td>
                <button class="admin-btn primary ship-update-btn" data-id="${o.id}" style="padding:5px 10px;font-size:12px;">
                  Update Courier
                </button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('.ship-update-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const order = dispatchableOrders.find(o => o.id === btn.dataset.id);
      if (order) openShippingModal(order, () => renderShipping(container));
    });
  });
}

function openShippingModal(order, onSaved) {
  const modalHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
      <div>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);">Dispatch &amp; Tracking</p>
        <p style="font-size:13px;color:var(--text-secondary);">${order.orderNumber} · ${order.customerName}</p>
      </div>
      <button id="modal-close" class="admin-btn" style="padding:5px 10px;">✕</button>
    </div>

    <form id="shipping-form" style="display:flex;flex-direction:column;gap:14px;">
      <div>
        <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Courier Partner</label>
        <input id="ship-carrier" type="text" list="ship-carrier-list" class="admin-input" placeholder="e.g. DTDC" value="${order.carrierName || 'DTDC'}" required />
        <datalist id="ship-carrier-list">
          <option value="DTDC"></option>
          <option value="India Post"></option>
          <option value="Delhivery"></option>
          <option value="BlueDart"></option>
          <option value="Shadowfax"></option>
        </datalist>
      </div>

      <div>
        <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Consignment / Tracking Number</label>
        <input id="ship-awb" type="text" class="admin-input" placeholder="e.g. D12345678" value="${order.trackingNumber || ''}" required />
      </div>

      <div>
        <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Tracking Link (Optional)</label>
        <input id="ship-url" type="url" class="admin-input" placeholder="https://..." value="${order.trackingUrl || ''}" />
      </div>

      <div>
        <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Dispatch Date</label>
        <input id="ship-dispatch-date" type="date" class="admin-input" value="${order.dispatchedAt ? new Date(order.dispatchedAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)}" />
      </div>

      <div>
        <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;">Order Status Update</label>
        <select id="ship-status" class="admin-select">
          <option value="shipped" selected>Shipped (Dispatched to Courier)</option>
          <option value="processing">Processing (Packing in Hub)</option>
          <option value="delivered">Delivered</option>
        </select>
      </div>

      <button type="submit" id="ship-submit-btn" class="admin-btn primary" style="width:100%;justify-content:center;padding:10px;margin-top:10px;">
        Save Tracking Details
      </button>
    </form>
  `;

  const { overlay, close } = openModal(modalHtml);
  overlay.querySelector('#modal-close').addEventListener('click', close);

  overlay.querySelector('#shipping-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = overlay.querySelector('#ship-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Saving…';

    const carrierName = overlay.querySelector('#ship-carrier').value.trim();
    const trackingNumber = overlay.querySelector('#ship-awb').value.trim();
    let trackingUrl = overlay.querySelector('#ship-url').value.trim() || null;
    const dispatchDateVal = overlay.querySelector('#ship-dispatch-date')?.value;
    const dispatchedAt = dispatchDateVal ? new Date(dispatchDateVal).toISOString() : undefined;
    const status = overlay.querySelector('#ship-status').value;

    try {
      await updateOrderStatus(order.id, {
        status,
        carrierName,
        trackingNumber,
        trackingUrl,
        ...(dispatchedAt ? { dispatchedAt } : {}),
      });

      showToast('Changes saved.');
      close();
      onSaved();
    } catch (err) {
      showToast('Couldn’t save changes. Try again.', 'error');
      btn.disabled = false;
      btn.textContent = 'Save Tracking Details';
    }
  });
}
