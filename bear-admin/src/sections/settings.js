import { getSettings, saveSettings } from '../services/adminService.js';
import { spinner, showToast } from '../helpers.js';
import { supabase } from '../auth.js';
import { getIcon } from '../utils/icons.js';

export async function renderSettings(container) {
  container.innerHTML = spinner();
  const { settings = {}, _error } = await getSettings();

  if (_error) {
    container.innerHTML = `
      <div style="padding:40px;text-align:center;background:var(--bg-surface);border:1px solid var(--border-subtle);">
        <span style="font-size:36px;color:var(--error-text);margin-bottom:12px;display:inline-block;">${getIcon('settings')}</span>
        <p style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Error Loading Settings</p>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:20px;">${_error}</p>
        <button id="settings-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#settings-retry-btn')?.addEventListener('click', () => renderSettings(container));
    return;
  }

  container.innerHTML = `
    <div class="section-header">
      <div>
        <p class="section-title">Store Settings & System Configuration</p>
        <p class="section-subtitle">Operational parameters, unified WhatsApp Business integration, and security controls</p>
      </div>
      <button class="admin-btn primary" id="save-settings-btn">Save Settings</button>
    </div>

    <div style="display:flex;flex-direction:column;gap:20px;">
      <!-- Store Identity & WhatsApp -->
      <div class="card" style="padding:20px;">
        <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);margin-bottom:14px;">Store Identity & WhatsApp Business Line</p>
        
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">Store Name</label>
            <input id="set-store-name" type="text" class="admin-input" value="${settings.storeName || settings.store_name || 'BEAR Store (The Bear Company)'}" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">Unified WhatsApp Business Number (Locked)</label>
            <input id="set-whatsapp" type="text" class="admin-input" value="${settings.whatsappNumber || settings.whatsapp_number || '919605210198'}" readonly style="opacity:0.8;cursor:not-allowed;" />
            <p style="font-size:10px;color:var(--text-secondary);margin-top:2px;">Enforced across all customer WhatsApp order triggers.</p>
          </div>
        </div>
      </div>

      <!-- Business Location & Order Flow -->
      <div class="card" style="padding:20px;">
        <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);margin-bottom:14px;">Business Location &amp; Order Flow</p>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">Business Location</label>
            <input type="text" class="admin-input" value="Ambalapuzha, Alappuzha, Kerala, India — 688561" readonly style="opacity:0.8;cursor:not-allowed;" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">Shipping &amp; Stock Reservation Expiry</label>
            <input id="set-expiry" type="text" class="admin-input" value="Standard Courier (DTDC) · ${settings.reservationExpiryMinutes || 120}m Reservation" readonly style="opacity:0.8;cursor:not-allowed;" />
            <p style="font-size:10px;color:var(--text-secondary);margin-top:2px;">Shipping charges confirmed on WhatsApp; reservations swept every 60s.</p>
          </div>
        </div>
      </div>

      <!-- System Status (from actual API response) -->
      <div class="card" style="padding:20px;">
        <p style="font-size:14px;font-weight:700;color:var(--text-main);margin-bottom:14px;">System &amp; Configuration Status</p>
        
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#FAFAFA;border:1px solid var(--border-subtle);border-radius:8px;">
            <div style="display:flex;align-items:center;gap:10px;">
              <span style="color:var(--success-text);display:inline-flex;">${getIcon('server')}</span>
              <span style="font-size:13px;color:var(--text-main);">Admin Settings API</span>
            </div>
            <span class="badge badge-green">Connected</span>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#FAFAFA;border:1px solid var(--border-subtle);border-radius:8px;">
            <div style="display:flex;align-items:center;gap:10px;">
              <span style="color:var(--text-secondary);display:inline-flex;">${getIcon('clock')}</span>
              <span style="font-size:13px;color:var(--text-main);">WhatsApp Business Number</span>
            </div>
            <span class="badge badge-zinc">${settings.whatsappNumber || settings.whatsapp_number || '919605210198'}</span>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#FAFAFA;border:1px solid var(--border-subtle);border-radius:8px;">
            <div style="display:flex;align-items:center;gap:10px;">
              <span style="color:var(--text-secondary);display:inline-flex;">${getIcon('settings')}</span>
              <span style="font-size:13px;color:var(--text-main);">Online Payment Gateway</span>
            </div>
            <span class="badge badge-zinc">Unavailable (WhatsApp flow)</span>
          </div>
        </div>
      </div>

      <!-- Administrator Credentials & Password -->
      <div class="card" style="padding:20px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
          <span style="color:#f59e0b;display:inline-flex;">${getIcon('key')}</span>
          <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);">Change Admin Password</p>
        </div>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">
          Update your cryptographic Supabase password directly from this session.
        </p>

        <form id="change-pass-form" style="display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:end;">
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">New Password</label>
            <input id="set-new-pass" type="password" class="admin-input" placeholder="••••••••••••" minlength="6" required autocomplete="new-password" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;">Confirm New Password</label>
            <input id="set-confirm-pass" type="password" class="admin-input" placeholder="••••••••••••" minlength="6" required autocomplete="new-password" />
          </div>
          <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;">
            <button type="submit" id="update-pass-btn" class="admin-btn primary" style="display:inline-flex;align-items:center;gap:6px;">
              ${getIcon('check')}
              <span>Update Password</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  container.querySelector('#save-settings-btn')?.addEventListener('click', async () => {
    const btn = container.querySelector('#save-settings-btn');
    btn.disabled = true;
    btn.textContent = 'Saving…';

    const storeName = container.querySelector('#set-store-name').value.trim();
    try {
      await saveSettings({ storeName, store_name: storeName });
      showToast('Changes saved.');
      btn.disabled = false;
      btn.textContent = 'Save Settings';
    } catch {
      showToast('Couldn’t save changes. Try again.', 'error');
      btn.disabled = false;
      btn.textContent = 'Save Settings';
    }
  });

  // Handle Admin Password Change directly with Supabase Auth
  container.querySelector('#change-pass-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = container.querySelector('#update-pass-btn');
    const newPass = container.querySelector('#set-new-pass').value;
    const confirmPass = container.querySelector('#set-confirm-pass').value;

    if (newPass.length < 6) {
      showToast('Password must be at least 6 characters.', 'error');
      return;
    }

    if (newPass !== confirmPass) {
      showToast('Passwords do not match. Please re-type.', 'error');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Updating Password...';

    try {
      const { error } = await supabase.auth.updateUser({ password: newPass });
      if (error) throw error;
      showToast('Admin password updated successfully!');
      container.querySelector('#set-new-pass').value = '';
      container.querySelector('#set-confirm-pass').value = '';
    } catch (err) {
      showToast(err.message || 'Failed to update password.', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = `
        ${getIcon('check')}
        <span>Update Password</span>
      `;
    }
  });
}
