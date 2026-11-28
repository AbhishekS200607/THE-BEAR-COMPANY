import { collections } from '../data/collections.js';
import { remember, invalidate, invalidatePrefix } from './cacheService.js';
import { API_V1 } from '../config/api.js';

const API_BASE = API_V1;
const STORE_CACHE_TTL_MS = 15 * 1000;

let catalogStatus = {
  source: 'live', // 'live' | 'empty' | 'error'
  lastError: null,
};

export function getCatalogStatus() {
  return { ...catalogStatus, isStale: catalogStatus.source === 'error' };
}

export function invalidateProductCaches(slug = null) {
  invalidate('all_live_products');
  invalidatePrefix('products:');
  invalidatePrefix('featured:');
  invalidatePrefix('bestsellers:');
  invalidatePrefix('newArrivals:');
  invalidatePrefix('search:');
  if (slug) {
    invalidate(`product:${slug}`);
  } else {
    invalidatePrefix('product:');
  }
}

export function retryCatalogLoad() {
  invalidateProductCaches();
  return fetchAllLiveProducts();
}

async function fetchAllLiveProducts() {
  return remember('all_live_products', async () => {
    try {
      const res = await fetch(`${API_BASE}/products`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        catalogStatus = {
          source: json.data.length === 0 ? 'empty' : 'live',
          lastError: null,
        };
        return json.data.map(normalizeProduct);
      }
      throw new Error('Invalid products response');
    } catch (err) {
      catalogStatus = {
        source: 'error',
        lastError: err.message,
      };
      throw err;
    }
  }, STORE_CACHE_TTL_MS);
}

export async function getAllActiveProducts() {
  return fetchAllLiveProducts();
}

function normalizeProduct(p) {
  const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  const sizeMap = new Map();

  (p.sizes || []).forEach((s) => {
    const sizeName = typeof s === 'string' ? s : s.size;
    if (!sizeName) return;
    const isAvail = s.available !== undefined ? Boolean(s.available) : true;
    if (!sizeMap.has(sizeName)) {
      sizeMap.set(sizeName, {
        size: sizeName,
        variantId: s.variantId || null,
        available: isAvail,
        sku: s.sku || null,
      });
    } else if (isAvail) {
      sizeMap.get(sizeName).available = true;
    }
  });

  const uniqueSizes = Array.from(sizeMap.values()).sort((a, b) => {
    const idxA = SIZE_ORDER.indexOf(a.size);
    const idxB = SIZE_ORDER.indexOf(b.size);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.size.localeCompare(b.size);
  });

  return {
    ...p,
    createdAt: p.createdAt || p.created_at || null,
    fit: p.fit || p.fit_details || p.fitDetails || null,
    fabric: p.fabric || p.fabric_details || p.fabricDetails || null,
    care: p.care || p.care_instructions || p.careInstructions || null,
    delivery: p.delivery || p.delivery_info || p.deliveryInfo || null,
    rating: Number(p.reviewCount || 0) > 0 && p.rating ? Number(p.rating) : null,
    reviewCount: Number(p.reviewCount || 0),
    sizes: uniqueSizes,
    variants: p.variants || p.sizes || [],
    imagesByColour: p.imagesByColour || null,
    primaryImageByColour: p.primaryImageByColour || null,
    sellingMode: p.sellingMode || p.selling_mode || 'regular',
    effectiveStatus:
      p.effectiveStatus ||
      (p.isComingSoon ? 'coming_soon' : p.isPreorder ? 'preorder' : p.isStockout ? 'stockout' : 'in_stock'),
    isComingSoon: Boolean(p.isComingSoon),
    isPreorder: Boolean(p.isPreorder),
    isStockout: Boolean(p.isStockout),
    comingSoonLaunchDate: p.comingSoonLaunchDate || p.coming_soon_launch_date || null,
    preorderClosingDate: p.preorderClosingDate || p.preorder_closing_date || null,
    preorderDispatchWindow: p.preorderDispatchWindow || p.preorder_dispatch_window || null,
  };
}

export async function getProducts(mode, filters = {}, sort = 'featured') {
  const key = `products:${mode}:${JSON.stringify(filters)}:${sort}`;
  return remember(key, async () => {
    const all = await fetchAllLiveProducts();
    let result = all.filter((p) => p.mode === mode);

    // Apply category filter
    if (filters.category && filters.category !== 'all') {
      result = result.filter((p) => (p.category || '').toLowerCase() === filters.category.toLowerCase());
    }

    // Apply size filter
    if (filters.sizes && filters.sizes.length > 0) {
      result = result.filter((p) =>
        (p.sizes || []).some((s) => filters.sizes.includes(s.size) && s.available)
      );
    }

    // Apply colour filter
    if (filters.colours && filters.colours.length > 0) {
      result = result.filter((p) =>
        (p.colours || []).some((c) => filters.colours.includes(c.id))
      );
    }

    // Apply price filter
    if (filters.minPrice !== undefined) {
      result = result.filter((p) => p.price >= filters.minPrice);
    }
    if (filters.maxPrice !== undefined) {
      result = result.filter((p) => p.price <= filters.maxPrice);
    }

    // Apply sort
    switch (sort) {
      case 'price-asc':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'newest':
        result.sort((a, b) => new Date(b.createdAt || b.created_at || 0) - new Date(a.createdAt || a.created_at || 0));
        break;
      case 'rating':
        result.sort((a, b) => b.rating - a.rating);
        break;
      case 'featured':
      default:
        result.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
    }

    return result;
  }, STORE_CACHE_TTL_MS);
}

export async function getProductBySlug(slug, { forceRefresh = false } = {}) {
  if (forceRefresh) {
    invalidate(`product:${slug}`);
  }
  return remember(`product:${slug}`, async () => {
    try {
      const res = await fetch(`${API_BASE}/products/${encodeURIComponent(slug)}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          return normalizeProduct(json.data);
        }
      }
      if (res.status === 404) return null;
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.warn('[BEAR Store] Could not fetch product by slug from API:', err.message);
      throw err;
    }
  }, STORE_CACHE_TTL_MS);
}

export async function getCollections(mode) {
  return remember(`collections:${mode}`, async () => {
    return collections[mode] || [];
  });
}

export async function searchProducts(query, mode) {
  if (!query || query.trim().length < 2) return [];
  return remember(`search:${mode}:${query.trim().toLowerCase()}`, async () => {
    const q = query.trim().toLowerCase();
    const all = await fetchAllLiveProducts();
    return all.filter(
      (p) =>
        (mode ? p.mode === mode : true) &&
        (p.name.toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q))
    );
  }, STORE_CACHE_TTL_MS);
}

export async function getFeatured(mode) {
  return remember(`featured:${mode}`, async () => {
    const all = await fetchAllLiveProducts();
    return all.filter((p) => p.mode === mode && p.featured);
  }, 60 * 1000);
}

export async function getBestsellers(mode) {
  return remember(`bestsellers:${mode}`, async () => {
    const all = await fetchAllLiveProducts();
    return all.filter((p) => p.mode === mode && p.bestseller);
  }, 60 * 1000);
}

export async function getNewArrivals(mode) {
  return remember(`newArrivals:${mode}`, async () => {
    const all = await fetchAllLiveProducts();
    const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const modeProducts = all.filter((p) => p.mode === mode);
    
    // Check for products created in the last 14 days or explicitly marked new
    const recent = modeProducts.filter((p) => {
      if (p.new) return true;
      const created = p.createdAt || p.created_at;
      if (created) {
        const diff = now - new Date(created).getTime();
        return diff >= 0 && diff <= FOURTEEN_DAYS_MS;
      }
      return false;
    });

    const candidateList = recent.length > 0 ? recent : modeProducts;
    return [...candidateList]
      .sort((a, b) => new Date(b.createdAt || b.created_at || 0) - new Date(a.createdAt || a.created_at || 0))
      .slice(0, 4);
  }, 60 * 1000);
}

export default { getProducts, getProductBySlug, getCollections, searchProducts, getFeatured, getBestsellers, getNewArrivals };
