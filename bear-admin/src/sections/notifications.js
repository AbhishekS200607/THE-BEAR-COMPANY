import { getNotifications, markNotificationsRead } from '../services/adminService.js';
import { spinner, showToast } from '../helpers.js';
import { getIcon } from '../utils/icons.js';
import { navigateAdmin } from '../main.js';

export async function renderNotifications(container) {
  container.innerHTML = spinner();
  const { notifications = [], _error } = await getNotifications();

  if (_error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <span style="font-size:32px;color:var(--error-text);margin-bottom:12px;display:inline-block;">${getIcon('notifications')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Couldn’t load this list.</p>
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:20px;">${_error}</p>
        <button id="notif-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#notif-retry-btn')?.addEventListener('click', () => renderNotifications(container));
    return;
  }

  let filterMode = 'unread';

  function renderView() {
    const unreadCount = notifications.filter((n) => !n.read).length;
    const displayed = filterMode === 'unread' ? notifications.filter((n) => !n.read) : notifications;

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Notifications</h1>
          <p class="section-subtitle">${unreadCount} unread · ${notifications.length} total</p>
        </div>
        <button class="admin-btn" id="mark-all-read-btn" ${unreadCount === 0 ? 'disabled' : ''}>Mark All Read</button>
      </div>

      <!-- Filter Tabs -->
      <div style="display:flex;gap:8px;margin-bottom:16px;">
        <button type="button" class="admin-btn notif-filter-btn ${filterMode === 'unread' ? 'primary' : ''}" data-filter="unread">
          Unread (${unreadCount})
        </button>
        <button type="button" class="admin-btn notif-filter-btn ${filterMode === 'all' ? 'primary' : ''}" data-filter="all">
          All (${notifications.length})
        </button>
      </div>

      <!-- Notifications List -->
      <div style="display:flex;flex-direction:column;gap:10px;">
        ${displayed.length === 0 ? `
          <div class="card" style="padding:36px;text-align:center;">
            <span style="font-size:28px;color:var(--success-text);margin-bottom:8px;display:inline-block;">${getIcon('checkCircle')}</span>
            <p style="color:var(--text-main);font-size:15px;font-weight:600;">${filterMode === 'unread' ? 'No unread notifications' : 'No notifications'}</p>
            <p style="font-size:13px;color:var(--text-secondary);margin-top:4px;">${filterMode === 'unread' ? 'Switch to All to review earlier alerts.' : 'Alerts for orders and stock will appear here.'}</p>
          </div>
        ` : displayed.map((n) => {
          const relatedSection = n.type === 'order' ? 'orders' : n.type === 'inventory' ? 'inventory' : null;
          return `
          <div class="card" style="padding:16px;display:flex;align-items:flex-start;gap:14px;border-left:3px solid ${n.read ? 'var(--border-subtle)' : 'var(--text-main)'};">
            <span style="font-size:20px;color:${n.type === 'order' ? 'var(--success-text)' : n.type === 'inventory' ? 'var(--pending-text)' : 'var(--text-main)'};flex-shrink:0;margin-top:2px;display:inline-flex;">
              ${n.type === 'order' ? getIcon('orders') : n.type === 'inventory' ? getIcon('alertTriangle') : getIcon('shipping')}
            </span>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <p style="font-size:14px;font-weight:${n.read ? '500' : '700'};color:var(--text-main);">${n.title}</p>
                  <span class="badge ${n.read ? 'badge-zinc' : 'badge-amber'}">${n.read ? 'Read' : 'Unread'}</span>
                </div>
                <span style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">${n.time || ''}</span>
              </div>
              <p style="font-size:13.5px;color:var(--text-secondary);line-height:1.45;">${n.desc || ''}</p>
              ${relatedSection ? `
                <div style="margin-top:8px;">
                  <button type="button" class="admin-btn notif-jump-btn" data-nav="${relatedSection}" style="padding:4px 10px;font-size:12px;">
                    Open ${relatedSection === 'orders' ? 'Orders' : 'Inventory'} →
                  </button>
                </div>
              ` : ''}
            </div>
          </div>
        `;
        }).join('')}
      </div>
    `;

    container.querySelectorAll('.notif-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterMode = btn.dataset.filter || 'unread';
        renderView();
      });
    });

    container.querySelectorAll('.notif-jump-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        if (target) navigateAdmin(target);
      });
    });

    container.querySelector('#mark-all-read-btn')?.addEventListener('click', async () => {
      try {
        await markNotificationsRead();
        showToast('Changes saved.');
        renderNotifications(container);
      } catch {
        showToast('Couldn’t save changes. Try again.', 'error');
      }
    });
  }

  renderView();
}
