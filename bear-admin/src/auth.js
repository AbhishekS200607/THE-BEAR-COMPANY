import { createClient } from '@supabase/supabase-js';
import { API_ADMIN } from './config/api.js';

const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || 'https://flxccuowqflxtwtynvml.supabase.co';
const SUPABASE_ANON_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || 'sb_publishable_a97yBCvUiIhQOGxpnXG2MA_Z9OVx83s';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    storage: window.localStorage,
  },
});

let cachedSession = null;

export async function getSession() {
  if (cachedSession?.access_token) return cachedSession;
  const { data: { session } } = await supabase.auth.getSession();
  cachedSession = session;
  return session;
}

export async function getAccessToken() {
  const session = await getSession();
  return session?.access_token || null;
}

export async function getCurrentUser() {
  const session = await getSession();
  return session?.user || null;
}

export async function isAuthenticated() {
  const session = await getSession();
  return !!session?.access_token;
}

export async function logout() {
  cachedSession = null;
  await supabase.auth.signOut();
}

export function renderAuthGate(container, onSuccess) {
  container.innerHTML = `
    <div style="min-height:100vh;background:var(--bg-page);display:flex;align-items:center;justify-content:center;padding:16px;">
      <div style="width:100%;max-width:380px;">
        <div style="text-align:center;margin-bottom:24px;">
          <p style="font-family:'Space Grotesk',sans-serif;font-size:28px;font-weight:700;letter-spacing:-0.02em;color:var(--text-main);">
            BEAR<span style="color:var(--text-secondary);">.</span>
          </p>
          <p style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-top:4px;">
            Admin Console Sign In
          </p>
        </div>

        <div class="card" style="padding:28px;box-shadow:0 4px 16px rgba(24,24,27,0.05);">
          <div style="margin-bottom:16px;">
            <label for="auth-email" style="display:block;font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Admin Email</label>
            <input id="auth-email" type="email" class="admin-input" placeholder="admin@bear.in" autocomplete="email" />
          </div>

          <div style="margin-bottom:20px;">
            <label for="auth-password" style="display:block;font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Password</label>
            <input id="auth-password" type="password" class="admin-input" placeholder="••••••••" autocomplete="current-password" />
          </div>

          <div id="auth-error" style="display:none;margin-bottom:14px;padding:10px 12px;border-radius:8px;background:var(--error-bg);border:1px solid #FECACA;color:var(--error-text);font-size:13px;"></div>

          <button id="auth-submit" class="admin-btn primary" style="width:100%;padding:10px 14px;font-size:14px;">
            Sign In
          </button>
        </div>

        <p style="text-align:center;font-size:12px;color:var(--text-secondary);margin-top:16px;">
          BEAR &amp; SOW · Store Administration
        </p>
      </div>
    </div>
  `;

  const emailEl = container.querySelector('#auth-email');
  const passEl = container.querySelector('#auth-password');
  const errorEl = container.querySelector('#auth-error');
  const submitBtn = container.querySelector('#auth-submit');

  async function attempt() {
    const email = emailEl.value.trim().toLowerCase();
    const password = passEl.value;

    if (!email || !password) {
      errorEl.textContent = 'Please enter both email and password.';
      errorEl.style.display = 'block';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Verifying Credentials...';
    errorEl.style.display = 'none';

    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session) {
        throw new Error(error?.message || 'Invalid email or password.');
      }

      cachedSession = data.session;

      // Verify admin role directly against backend
      const checkRes = await fetch(`${API_ADMIN}/dashboard`, {
        headers: {
          'Authorization': `Bearer ${data.session.access_token}`,
        },
      });

      if (checkRes.status === 403) {
        await supabase.auth.signOut();
        cachedSession = null;
        throw new Error('Access Denied: Your account does not have administrative privileges.');
      }

      if (!checkRes.ok) {
        throw new Error(`Authentication verification failed (${checkRes.status}).`);
      }

      onSuccess();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.style.display = 'block';
      passEl.value = '';
      passEl.focus();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In with Supabase';
    }
  }

  submitBtn.addEventListener('click', attempt);
  passEl.addEventListener('keydown', e => { if (e.key === 'Enter') attempt(); });
  emailEl.addEventListener('keydown', e => { if (e.key === 'Enter') passEl.focus(); });
}
