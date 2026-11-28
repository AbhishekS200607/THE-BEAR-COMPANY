/**
 * Recently Viewed Products Service
 * Tracks customer's last viewed garments across PDPs.
 */

import { get } from '../utils/storage.js';

const STORAGE_PREFIX = 'bear_recently_viewed_';
const MAX_ITEMS = 6;

function getScopedStorageKey() {
  const session = get('bear_auth_session');
  const userId = session?.user?.id;
  return userId ? `${STORAGE_PREFIX}user_${userId}` : `${STORAGE_PREFIX}guest`;
}

export function recordView(productId) {
  if (!productId) return;
  try {
    const key = getScopedStorageKey();
    const raw = localStorage.getItem(key);
    let list = raw ? JSON.parse(raw) : [];

    // Remove if already exists, then push to front
    list = list.filter((id) => id !== productId);
    list.unshift(productId);

    if (list.length > MAX_ITEMS) {
      list = list.slice(0, MAX_ITEMS);
    }

    localStorage.setItem(key, JSON.stringify(list));
  } catch (err) {
    console.warn('Could not record recently viewed product:', err);
  }
}

export function getRecentlyViewedIds() {
  try {
    const raw = localStorage.getItem(getScopedStorageKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function clearRecentlyViewed() {
  try {
    localStorage.removeItem(getScopedStorageKey());
  } catch {}
}

export default { recordView, getRecentlyViewedIds, clearRecentlyViewed };

