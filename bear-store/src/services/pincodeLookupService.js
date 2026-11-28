import { API_V1 } from '../config/api.js';

/**
 * Client-side service for server-backed Indian PIN code & locality lookup.
 * Keeps the 165k-row CSV on the Express API and out of the browser bundle.
 */
export async function lookupPincodes({ q = '', district = '', state = '', limit = 12, signal } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q.trim());
  if (district) params.set('district', district.trim());
  if (state) params.set('state', state.trim());
  if (limit) params.set('limit', String(limit));

  const res = await fetch(`${API_V1}/pincodes/lookup?${params.toString()}`, { signal });
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error?.message || errJson.message || `Lookup failed (HTTP ${res.status})`);
  }
  const json = await res.json();
  return json.data || { results: [], totalMatches: 0 };
}

export async function lookupExactPincode(pincode, { signal } = {}) {
  const clean = String(pincode || '').trim();
  const res = await fetch(`${API_V1}/pincodes/${encodeURIComponent(clean)}`, { signal });
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error?.message || errJson.message || `PIN lookup failed (HTTP ${res.status})`);
  }
  const json = await res.json();
  return json.data || { validFormat: false, results: [], totalMatches: 0 };
}
