import { getDashboard, getOrders } from '../services/adminService.js';
import { fmtCurrency, fmt, statusBadge, timeAgo, spinner } from '../helpers.js';
import { getIcon } from '../utils/icons.js';
import { navigateAdmin } from '../main.js';

export async function renderDashboard(container) {
  container.innerHTML = spinner();
  const [data, ordersRes] = await Promise.all([
    getDashboard(),
    getOrders('all').catch(() => ({ _error: true, orders: [] })),
  ]);

  if (data._error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <span style="font-size:32px;color:var(--error-text);margin-bottom:12px;display:inline-block;">${getIcon('error')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load dashboard</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${data._error}</p>
        <button id="dash-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#dash-retry-btn')?.addEventListener('click', () => renderDashboard(container));
    return;
  }

  const pendingVal = typeof data.pendingWhatsApp === 'number' ? fmt(data.pendingWhatsApp) : 'Unavailable';
  const readyDispatchCount =
    typeof data.confirmed === 'number' || typeof data.processing === 'number'
      ? fmt((data.confirmed || 0) + (data.processing || 0))
      : 'Unavailable';
  const cancelCount = ordersRes?._error
    ? 'Unavailable'
    : fmt((ordersRes?.orders || []).filter((o) => o.status !== 'cancelled' && (o.adminNotes || '').includes('[CANCELLATION REQUESTED]')).length);
  const lowStockVal = typeof data.lowStockCount === 'number' ? fmt(data.lowStockCount) : 'Unavailable';

  const statuses = [
    { label: 'Awaiting Confirmation', value: data.pendingWhatsApp ?? 0, color: '#D97706' },
    { label: 'Confirmed', value: data.confirmed ?? 0, color: '#2563EB' },
    { label: 'Processing', value: data.processing ?? 0, color: '#7C3AED' },
    { label: 'Shipped', value: data.shipped ?? 0, color: '#0891B2' },
    { label: 'Delivered', value: data.delivered ?? 0, color: '#16A34A' },
    { label: 'Cancelled', value: data.cancelled ?? 0, color: '#DC2626' },
  ];

  const totalRev = typeof data.totalRevenue === 'number' ? data.totalRevenue : null;
  const bearRev = typeof data.bearRevenue === 'number' ? data.bearRevenue : 0;
  const sowRev = typeof data.sowRevenue === 'number' ? data.sowRevenue : 0;
  const bearPct = totalRev && totalRev > 0 ? Math.round((bearRev / totalRev) * 100) : 50;
  const sowPct = totalRev && totalRev > 0 ? 100 - bearPct : 50;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title">Dashboard</h1>
        <p class="section-subtitle">Actionable store queue and live order summary</p>
      </div>
    </div>

    <!-- Actionable Queue Cards First -->
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:20px;">
      <button type="button" class="card dash-action-card" data-nav="orders" data-filter="pending_whatsapp" style="padding:18px 20px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;">
        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Awaiting confirmation</span>
        <span style="font-family:'Space Grotesk',sans-serif;font-size:28px;font-weight:700;color:var(--pending-text);">${pendingVal}</span>
        <span class="badge badge-amber" style="width:fit-content;">WhatsApp Queue →</span>
      </button>

      <button type="button" class="card dash-action-card" data-nav="orders" data-filter="confirmed" style="padding:18px 20px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;">
        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Ready to dispatch</span>
        <span style="font-family:'Space Grotesk',sans-serif;font-size:28px;font-weight:700;color:var(--text-main);">${readyDispatchCount}</span>
        <span class="badge badge-blue" style="width:fit-content;">Confirmed / Packing →</span>
      </button>

      <button type="button" class="card dash-action-card" data-nav="cancellations" style="padding:18px 20px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;">
        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Cancellation requests</span>
        <span style="font-family:'Space Grotesk',sans-serif;font-size:28px;font-weight:700;color:var(--error-text);">${cancelCount}</span>
        <span class="badge badge-red" style="width:fit-content;">Review Requests →</span>
      </button>

      <button type="button" class="card dash-action-card" data-nav="inventory" style="padding:18px 20px;text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:6px;">
        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Low stock</span>
        <span style="font-family:'Space Grotesk',sans-serif;font-size:28px;font-weight:700;color:var(--error-text);">${lowStockVal}</span>
        <span class="badge badge-zinc" style="width:fit-content;">Check Inventory →</span>
      </button>
    </div>

    <!-- Summary Metrics + Status Breakdown -->
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:20px;">
      <div class="card" style="padding:18px 20px;">
        <p style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:14px;">Order Status Breakdown</p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${statuses.map((s) => {
            const pct = data.totalOrders > 0 ? Math.round((s.value / data.totalOrders) * 100) : 0;
            return `
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span style="font-size:13px;color:var(--text-secondary);">${s.label}</span>
                <div style="display:flex;align-items:center;gap:10px;">
                  <div style="width:90px;height:6px;background:#F4F4F5;border-radius:9999px;overflow:hidden;">
                    <div style="width:${pct}%;height:100%;background:${s.color};border-radius:9999px;"></div>
                  </div>
                  <span style="font-family:'Space Grotesk',sans-serif;font-size:13px;font-weight:700;color:var(--text-main);min-width:24px;text-align:right;">${s.value}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card" style="padding:18px 20px;">
        <p style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:14px;">Sales Summary</p>
        <div style="display:flex;justify-content:space-between;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--border-subtle);">
          <div>
            <p style="font-size:12px;color:var(--text-secondary);">Total Order Value</p>
            <p style="font-family:'Space Grotesk',sans-serif;font-size:22px;font-weight:700;color:var(--text-main);">${totalRev !== null ? fmtCurrency(totalRev) : 'Unavailable'}</p>
          </div>
          <div style="text-align:right;">
            <p style="font-size:12px;color:var(--text-secondary);">Total Orders</p>
            <p style="font-family:'Space Grotesk',sans-serif;font-size:22px;font-weight:700;color:var(--text-main);">${typeof data.totalOrders === 'number' ? fmt(data.totalOrders) : 'Unavailable'}</p>
          </div>
        </div>

        <div style="margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
            <span style="font-size:13px;color:var(--text-secondary);">BEAR</span>
            <span style="font-size:13px;font-weight:600;color:var(--text-main);">${fmtCurrency(bearRev)} (${bearPct}%)</span>
          </div>
          <div style="height:8px;background:#F4F4F5;border-radius:9999px;overflow:hidden;">
            <div style="width:${bearPct}%;height:100%;background:#18181B;border-radius:9999px;"></div>
          </div>
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
            <span style="font-size:13px;color:var(--text-secondary);">SOW</span>
            <span style="font-size:13px;font-weight:600;color:#6E423B;">${fmtCurrency(sowRev)} (${sowPct}%)</span>
          </div>
          <div style="height:8px;background:#F4F4F5;border-radius:9999px;overflow:hidden;">
            <div style="width:${sowPct}%;height:100%;background:#80534C;border-radius:9999px;"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- Recent Orders -->
    <div class="card">
      <div style="padding:14px 18px;border-bottom:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;">
        <p style="font-size:14px;font-weight:700;color:var(--text-main);">Recent Orders</p>
        <button class="admin-btn" id="dash-view-orders" style="padding:5px 12px;font-size:12px;">View All</button>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th>Order</th><th>Customer</th><th>Status</th><th>Total</th><th>Time</th>
          </tr></thead>
          <tbody>
            ${(data.recentOrders || []).length === 0 ? `
              <tr><td colspan="5" style="text-align:center;color:var(--text-secondary);padding:32px;">No orders recorded yet.</td></tr>
            ` : (data.recentOrders || []).map((o) => `
              <tr>
                <td style="font-family:monospace;font-weight:600;">${o.orderNumber}</td>
                <td>${o.customerName}</td>
                <td>${statusBadge(o.status)}</td>
                <td style="font-weight:600;">${fmtCurrency(o.totalAmount)}</td>
                <td style="color:var(--text-secondary);">${timeAgo(o.createdAt)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelectorAll('.dash-action-card').forEach((card) => {
    card.addEventListener('click', () => {
      const target = card.dataset.nav;
      const filter = card.dataset.filter;
      if (target) {
        navigateAdmin(target, filter ? { filter } : {});
      }
    });
  });

  container.querySelector('#dash-view-orders')?.addEventListener('click', () => {
    navigateAdmin('orders');
  });
}
