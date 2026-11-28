import { getOrders, updateOrderStatus } from '../services/adminService.js';
import { fmtCurrency, fmtDate, timeAgo, openModal, showToast, spinner } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

export async function renderCancellations(container, filter = 'all') {
  container.innerHTML = `
    <div style="padding:32px;display:flex;justify-content:center;align-items:center;">
      <p style="color:var(--text-secondary);font-size:13px;">Loading cancellations & requests...</p>
    </div>
  `;

  const { orders = [], _error } = await getOrders('all');

  if (_error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load this list.</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${_error}</p>
        <button id="cancel-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#cancel-retry-btn')?.addEventListener('click', () => renderCancellations(container, filter));
    return;
  }

  // Filter for orders that are cancelled OR have cancellation requested
  const allCancellations = orders.filter(
    (o) => o.status === 'cancelled' || (o.adminNotes && o.adminNotes.includes('[CANCELLATION REQUESTED]'))
  );

  const pendingRequests = allCancellations.filter(
    (o) => o.status !== 'cancelled' && o.adminNotes && o.adminNotes.includes('[CANCELLATION REQUESTED]')
  );

  const approvedCancelled = allCancellations.filter((o) => o.status === 'cancelled');

  let filtered = allCancellations;
  if (filter === 'pending') filtered = pendingRequests;
  if (filter === 'approved') filtered = approvedCancelled;

  const totalValue = allCancellations.reduce((sum, o) => sum + (o.totalAmount || 0), 0);

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:20px;">
      
      <!-- Top Title Bar -->
      <div class="section-header" style="margin-bottom:0;">
        <div>
          <h1 class="section-title">Cancellations &amp; Return Requests</h1>
          <p class="section-subtitle">Review customer cancellation requests, reasons, and restock cancelled orders.</p>
        </div>
        <button id="refresh-cancellations-btn" class="admin-btn">
          <span style="display:inline-flex;align-items:center;">${getIcon('refresh')}</span>
          <span>Refresh List</span>
        </button>
      </div>

      <!-- Metric Summary Cards -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:14px;">
        <div class="card" style="padding:16px;">
          <p style="font-size:12px;color:var(--text-secondary);font-weight:600;">Pending Review</p>
          <div style="display:flex;align-items:baseline;gap:8px;margin-top:6px;">
            <span style="font-size:26px;font-weight:700;color:${pendingRequests.length > 0 ? 'var(--pending-text)' : 'var(--text-main)'};font-family:'Space Grotesk',sans-serif;">${pendingRequests.length}</span>
            <span style="font-size:12px;color:var(--text-secondary);">requires action</span>
          </div>
        </div>

        <div class="card" style="padding:16px;">
          <p style="font-size:12px;color:var(--text-secondary);font-weight:600;">Total Cancelled</p>
          <div style="display:flex;align-items:baseline;gap:8px;margin-top:6px;">
            <span style="font-size:26px;font-weight:700;color:var(--error-text);font-family:'Space Grotesk',sans-serif;">${approvedCancelled.length}</span>
            <span style="font-size:12px;color:var(--text-secondary);">orders restocked</span>
          </div>
        </div>

        <div class="card" style="padding:16px;">
          <p style="font-size:12px;color:var(--text-secondary);font-weight:600;">Total Value</p>
          <div style="display:flex;align-items:baseline;gap:8px;margin-top:6px;">
            <span style="font-size:26px;font-weight:700;color:var(--text-main);font-family:'Space Grotesk',sans-serif;">${fmtCurrency(totalValue)}</span>
          </div>
        </div>
      </div>

      <!-- Filter Tabs -->
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button class="admin-btn cancel-filter ${filter === 'all' ? 'primary' : ''}" data-filter="all">
          All Records (${allCancellations.length})
        </button>
        <button class="admin-btn cancel-filter ${filter === 'pending' ? 'primary' : ''}" data-filter="pending">
          Pending Review (${pendingRequests.length})
        </button>
        <button class="admin-btn cancel-filter ${filter === 'approved' ? 'primary' : ''}" data-filter="approved">
          Cancelled &amp; Restocked (${approvedCancelled.length})
        </button>
      </div>

      <!-- Cancellations Table -->
      <div class="card table-scroll">
        ${
          filtered.length === 0
            ? `<div style="padding:48px 24px;text-align:center;color:var(--text-secondary);font-size:14px;">
                 No results match these filters.
               </div>`
            : `
          <table>
            <thead>
              <tr>
                <th>Order Ref</th>
                <th>Customer</th>
                <th>Reason</th>
                <th>Items</th>
                <th>Amount</th>
                <th>Status</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map((o) => {
                  const isPending = o.status !== 'cancelled' && o.adminNotes && o.adminNotes.includes('[CANCELLATION REQUESTED]');
                  const reasonMatch = o.adminNotes ? o.adminNotes.match(/\[CANCELLATION REQUESTED\]:\s*([^(\n]+)/i) : null;
                  const reasonText = reasonMatch ? reasonMatch[1].trim() : (o.status === 'cancelled' ? (o.adminNotes || 'Direct cancellation') : 'Not specified');

                  return `
                    <tr>
                      <td style="font-family:monospace;font-weight:600;color:var(--text-main);">
                        ${o.orderNumber}
                      </td>
                      <td>
                        <p style="color:var(--text-main);font-weight:600;">${o.customerName}</p>
                        <p style="font-size:12px;color:var(--text-secondary);">+91 ${o.customerPhone}</p>
                      </td>
                      <td style="max-width:260px;">
                        <div style="background:${isPending ? 'var(--pending-bg)' : '#FAFAFA'};border:1px solid ${isPending ? '#FDE68A' : 'var(--border-subtle)'};padding:8px 10px;border-radius:8px;">
                          <p style="font-size:12.5px;color:${isPending ? 'var(--pending-text)' : 'var(--text-main)'};font-weight:600;">
                            ${reasonText}
                          </p>
                          <p style="font-size:11px;color:var(--text-secondary);margin-top:2px;">${timeAgo(o.createdAt)}</p>
                        </div>
                      </td>
                      <td>
                        ${(o.items || [])
                          .map((i) => `<div style="font-size:12.5px;color:var(--text-secondary);">${i.name} (${i.size}) × ${i.qty}</div>`)
                          .join('')}
                      </td>
                      <td style="font-weight:600;color:var(--text-main);">
                        ${fmtCurrency(o.totalAmount)}
                      </td>
                      <td>
                        ${
                          isPending
                            ? `<span class="badge badge-amber">Action Required</span>`
                            : `<span class="badge badge-red">Restocked</span>`
                        }
                      </td>
                      <td style="text-align:right;">
                        <div style="display:inline-flex;gap:6px;align-items:center;">
                          ${
                            isPending
                              ? `
                            <button class="admin-btn danger approve-cancel-btn" data-id="${o.id}" data-ref="${o.orderNumber}" style="padding:5px 10px;font-size:12px;">
                              Approve Cancel
                            </button>
                            <button class="admin-btn decline-cancel-btn" data-id="${o.id}" data-notes="${encodeURIComponent(o.adminNotes || '')}" style="padding:5px 10px;font-size:12px;">
                              Decline
                            </button>
                          `
                              : ''
                          }
                          <a href="https://wa.me/91${o.customerPhone}?text=${encodeURIComponent(`Hi ${o.customerName}, regarding your BEAR order ${o.orderNumber} cancellation request`)}" target="_blank" rel="noopener noreferrer" class="admin-btn" style="padding:5px 10px;font-size:12px;color:var(--success-text);" title="Open WhatsApp">
                            WhatsApp
                          </a>
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        `
        }
      </div>

    </div>
  `;

  // Attach tab filter clicks
  container.querySelectorAll('.cancel-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderCancellations(container, btn.dataset.filter);
    });
  });

  // Refresh button
  container.querySelector('#refresh-cancellations-btn')?.addEventListener('click', () => {
    renderCancellations(container, filter);
  });

  // Approve Cancellation (Releases stock and cancels order)
  container.querySelectorAll('.approve-cancel-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const orderId = btn.dataset.id;
      const orderRef = btn.dataset.ref;
      if (!confirm(`Are you sure you want to approve cancellation for order ${orderRef}? This will officially cancel the order and release reserved stock back into inventory.`)) {
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Cancelling...';

      try {
        await updateOrderStatus(orderId, {
          status: 'cancelled',
          adminNotes: `[CANCELLATION APPROVED & RESTOCKED] on ${new Date().toLocaleString('en-IN')}`,
        });
        showToast(`Order ${orderRef} cancelled & inventory restocked successfully.`, 'success');
        renderCancellations(container, filter);
      } catch (err) {
        showToast(err.message || 'Failed to cancel order', 'error');
        btn.disabled = false;
        btn.textContent = 'Approve Cancel';
      }
    });
  });

  // Decline Cancellation Request
  container.querySelectorAll('.decline-cancel-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const orderId = btn.dataset.id;
      const existingNotes = decodeURIComponent(btn.dataset.notes || '');

      const reason = prompt('Enter note for declining cancellation request (optional):', 'Customer advised order already prepared for shipping');
      if (reason === null) return;

      btn.disabled = true;
      btn.textContent = 'Updating...';

      try {
        const cleanedNotes = existingNotes.replace(/\[CANCELLATION REQUESTED\].*(\n|$)/i, '').trim();
        const updatedNotes = `[CANCELLATION DECLINED]: ${reason}\n${cleanedNotes}`.trim();

        await updateOrderStatus(orderId, {
          adminNotes: updatedNotes,
        });

        showToast('Cancellation request declined. Order remains active.', 'info');
        renderCancellations(container, filter);
      } catch (err) {
        showToast(err.message || 'Failed to update order', 'error');
        btn.disabled = false;
        btn.textContent = 'Decline';
      }
    });
  });
}

export default { renderCancellations };
