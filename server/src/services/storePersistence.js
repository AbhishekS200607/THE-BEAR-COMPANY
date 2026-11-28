import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { supabaseAdmin } from '../config/supabase.js';
import { env } from '../config/env.js';

const IS_PRODUCTION = env.NODE_ENV === 'production';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data');

if (!fs.existsSync(DATA_DIR)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {}
}

function safeReadJson(filePath, defaultData) {
  if (IS_PRODUCTION) {
    return defaultData;
  }
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error(`[storePersistence] Error reading ${filePath}:`, err.message);
  }
  safeWriteJson(filePath, defaultData);
  return defaultData;
}

function safeWriteJson(filePath, data) {
  if (IS_PRODUCTION) {
    return;
  }
  try {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.error(`[storePersistence] Failed writing ${filePath}:`, err.message);
  }
}

// ── Product ID to UUID mapping for Reviews FK integrity ──────────────────────

const PRODUCT_ID_MAP = {
  'bear-001': 'c0000001-0000-4000-8000-000000000001',
  'essential-oversized-tee': 'c0000001-0000-4000-8000-000000000001',
  'bear-002': 'c0000001-0000-4000-8000-000000000002',
  'training-tee': 'c0000001-0000-4000-8000-000000000002',
  'bear-003': 'c0000001-0000-4000-8000-000000000003',
  'training-shorts': 'c0000001-0000-4000-8000-000000000003',
  'bear-004': 'c0000001-0000-4000-8000-000000000004',
  'performance-joggers': 'c0000001-0000-4000-8000-000000000004',
  'bear-005': 'c0000001-0000-4000-8000-000000000005',
  'core-tank-top': 'c0000001-0000-4000-8000-000000000005',
  'bear-006': 'c0000001-0000-4000-8000-000000000006',
  'essential-hoodie': 'c0000001-0000-4000-8000-000000000006',
  'bear-007': 'c0000001-0000-4000-8000-000000000007',
  'athletic-shorts-7in': 'c0000001-0000-4000-8000-000000000007',
  'bear-008': 'c0000001-0000-4000-8000-000000000008',
  'compression-tee': 'c0000001-0000-4000-8000-000000000008',
  'sow-001': 'd0000001-0000-4000-8000-000000000001',
  'sculpt-flex-bra': 'd0000001-0000-4000-8000-000000000001',
  'sow-002': 'd0000001-0000-4000-8000-000000000002',
  'high-waist-ribbed-leggings': 'd0000001-0000-4000-8000-000000000002',
  'sow-003': 'd0000001-0000-4000-8000-000000000003',
  'cropped-zip-hoodie': 'd0000001-0000-4000-8000-000000000003',
  'sow-004': 'd0000001-0000-4000-8000-000000000004',
  'seamless-contour-shorts': 'd0000001-0000-4000-8000-000000000004',
  'sow-005': 'd0000001-0000-4000-8000-000000000005',
  'terracotta-contour-suit': 'd0000001-0000-4000-8000-000000000005',
  'sow-006': 'd0000001-0000-4000-8000-000000000006',
  'flow-studio-joggers': 'd0000001-0000-4000-8000-000000000006',
  'sow-007': 'd0000001-0000-4000-8000-000000000007',
  'ribbed-crop-tank': 'd0000001-0000-4000-8000-000000000007',
  'sow-008': 'd0000001-0000-4000-8000-000000000008',
  'sculpt-biker-set': 'd0000001-0000-4000-8000-000000000008',
};

function resolveProductId(pid) {
  if (!pid) return 'c0000001-0000-4000-8000-000000000001';
  if (PRODUCT_ID_MAP[pid]) return PRODUCT_ID_MAP[pid];
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(pid)) return pid;
  return 'c0000001-0000-4000-8000-000000000001';
}

// ── 1. Coupons ───────────────────────────────────────────────────────────────

const COUPONS_FILE = path.join(DATA_DIR, 'coupons.json');
const DEFAULT_COUPONS = [
  {
    id: 'a1111111-1111-4111-8111-111111111111',
    code: 'BEAR10',
    type: 'percentage',
    value: 10,
    minOrder: 999,
    min_order: 999,
    usageCount: 0,
    usage_count: 0,
    usageLimit: 100,
    usage_limit: 100,
    isActive: true,
    is_active: true,
    expiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: 'b2222222-2222-4222-8222-222222222222',
    code: 'WELCOME500',
    type: 'fixed',
    value: 500,
    minOrder: 2499,
    min_order: 2499,
    usageCount: 0,
    usage_count: 0,
    usageLimit: 50,
    usage_limit: 50,
    isActive: true,
    is_active: true,
    expiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: 'c3333333-3333-4333-8333-333333333333',
    code: 'DROP20',
    type: 'percentage',
    value: 20,
    minOrder: 3999,
    min_order: 3999,
    usageCount: 0,
    usage_count: 0,
    usageLimit: 25,
    usage_limit: 25,
    isActive: true,
    is_active: true,
    expiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
  },
];

let cachedCoupons = safeReadJson(COUPONS_FILE, DEFAULT_COUPONS);

function normalizeCoupon(row) {
  const isAct = row.isActive !== undefined ? Boolean(row.isActive) : (row.is_active !== undefined ? Boolean(row.is_active) : true);
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    value: Number(row.value),
    minOrder: Number(row.min_order ?? row.minOrder ?? 0),
    min_order: Number(row.min_order ?? row.minOrder ?? 0),
    usageCount: Number(row.usage_count ?? row.usageCount ?? 0),
    usage_count: Number(row.usage_count ?? row.usageCount ?? 0),
    usageLimit: Number(row.usage_limit ?? row.usageLimit ?? 100),
    usage_limit: Number(row.usage_limit ?? row.usageLimit ?? 100),
    isActive: isAct,
    is_active: isAct,
    expiresAt: row.expires_at || row.expiresAt || null,
    expires_at: row.expires_at || row.expiresAt || null,
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    created_at: row.created_at || row.createdAt || new Date().toISOString(),
    updatedAt: row.updated_at || row.updatedAt || new Date().toISOString(),
    updated_at: row.updated_at || row.updatedAt || new Date().toISOString(),
  };
}

function toCouponRow(c) {
  return {
    id: c.id,
    code: c.code.toUpperCase(),
    type: c.type || 'percentage',
    value: Number(c.value),
    min_order: Number(c.minOrder ?? c.min_order ?? 0),
    usage_count: Number(c.usageCount ?? c.usage_count ?? 0),
    usage_limit: Number(c.usageLimit ?? c.usage_limit ?? 100),
    is_active: c.isActive !== undefined ? Boolean(c.isActive) : (c.is_active !== undefined ? Boolean(c.is_active) : true),
    expires_at: c.expiresAt || c.expires_at || null,
    updated_at: new Date().toISOString(),
  };
}

export function getStoredCoupons() {
  return cachedCoupons;
}

export async function fetchStoredCoupons() {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from('coupons')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      if (IS_PRODUCTION) throw new Error(`Failed to fetch coupons from database: ${error.message}`);
      console.warn('[storePersistence] Supabase coupons fetch error, using local dev cache:', error.message);
    } else if (Array.isArray(data)) {
      cachedCoupons = data.map(normalizeCoupon);
      return cachedCoupons;
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }
  return cachedCoupons;
}

export async function saveStoredCoupons(coupons) {
  const normalized = coupons.map(normalizeCoupon);

  if (supabaseAdmin) {
    const rows = normalized.map(toCouponRow);
    if (rows.length > 0) {
      const { error } = await supabaseAdmin.from('coupons').upsert(rows, { onConflict: 'code' });
      if (error) {
        throw new Error(`Failed to persist coupons to database: ${error.message}`);
      }
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }

  cachedCoupons = normalized;
  safeWriteJson(COUPONS_FILE, cachedCoupons);
  return cachedCoupons;
}

export async function deleteStoredCoupon(id) {
  if (supabaseAdmin) {
    const { error } = await supabaseAdmin.from('coupons').delete().eq('id', id);
    if (error) {
      throw new Error(`Failed to delete coupon from database: ${error.message}`);
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }

  cachedCoupons = cachedCoupons.filter((c) => c.id !== id);
  safeWriteJson(COUPONS_FILE, cachedCoupons);
  return cachedCoupons;
}

export async function validateCouponCode(code, cartTotal) {
  if (!code || typeof code !== 'string') {
    return { valid: false, message: 'Coupon code required' };
  }
  const coupons = await fetchStoredCoupons();
  const c = coupons.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
  if (!c || (!c.isActive && !c.is_active)) {
    return { valid: false, message: 'Invalid or inactive coupon code' };
  }

  const expiresAt = c.expiresAt || c.expires_at;
  if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
    return { valid: false, message: 'Coupon code has expired' };
  }

  const min = c.minOrder !== undefined ? c.minOrder : (c.min_order !== undefined ? c.min_order : 0);
  if (cartTotal < min) {
    return { valid: false, message: `Minimum cart value of ₹${min} required for this coupon` };
  }

  const limit = c.usageLimit !== undefined ? c.usageLimit : c.usage_limit;
  const count = c.usageCount !== undefined ? c.usageCount : c.usage_count;
  if (limit && count >= limit) {
    return { valid: false, message: 'Coupon usage limit has been reached' };
  }

  let discountAmount = 0;
  if (c.type === 'percentage') {
    discountAmount = Math.round(cartTotal * (c.value / 100));
  } else {
    discountAmount = Math.min(cartTotal, c.value);
  }

  return {
    valid: true,
    code: c.code,
    type: c.type,
    value: c.value,
    discountAmount,
    discountPaise: discountAmount * 100,
    label: c.type === 'percentage' ? `${c.value}% Off Your Order` : `₹${c.value} Flat Off`,
  };
}

export function incrementCouponUsage(code) {
  if (!code || typeof code !== 'string') return null;
  const coupons = getStoredCoupons();
  const c = coupons.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
  if (!c) return null;

  c.usageCount = (c.usageCount || c.usage_count || 0) + 1;
  c.usage_count = c.usageCount;
  saveStoredCoupons(coupons);

  if (supabaseAdmin) {
    (async () => {
      try {
        await supabaseAdmin
          .from('coupons')
          .update({ usage_count: c.usageCount, updated_at: new Date().toISOString() })
          .eq('code', c.code.toUpperCase());
      } catch (err) {
        console.error('[storePersistence] Supabase coupon increment error:', err.message);
      }
    })();
  }

  return c;
}

export function decrementCouponUsage(code) {
  if (!code || typeof code !== 'string') return null;
  const coupons = getStoredCoupons();
  const c = coupons.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
  if (!c) return null;

  c.usageCount = Math.max(0, (c.usageCount || c.usage_count || 1) - 1);
  c.usage_count = c.usageCount;
  saveStoredCoupons(coupons);

  if (supabaseAdmin) {
    (async () => {
      try {
        await supabaseAdmin
          .from('coupons')
          .update({ usage_count: c.usageCount, updated_at: new Date().toISOString() })
          .eq('code', c.code.toUpperCase());
      } catch (err) {
        console.error('[storePersistence] Supabase coupon decrement error:', err.message);
      }
    })();
  }

  return c;
}

// ── 2. Promotions ────────────────────────────────────────────────────────────

const PROMOTIONS_FILE = path.join(DATA_DIR, 'promotions.json');
const DEFAULT_PROMOTIONS = {
  announcement_bar: {
    enabled: true,
    messages: [
      'STANDARD COURIER SHIPPING (DTDC & PARTNERS) — CONFIRMED ON WHATSAPP',
      'USE CODE BEAR10 FOR 10% OFF YOUR FIRST DROP',
      'ORDER & TRACK VIA WHATSAPP: +91 96052 10198',
    ],
  },
  hero_banner: {
    bear_title: 'BUILT FOR MORE.',
    sow_title: 'GOOD THINGS TAKE REPS.',
  },
  popup: {
    enabled: true,
    text: 'Unlock ₹500 off on your first order. Use code WELCOME500 at checkout.',
  },
};

let cachedPromotions = safeReadJson(PROMOTIONS_FILE, DEFAULT_PROMOTIONS);

export function getStoredPromotions() {
  return cachedPromotions;
}

export async function fetchStoredPromotions() {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from('store_settings')
      .select('value')
      .eq('key', 'promotions')
      .maybeSingle();
    if (error) {
      if (IS_PRODUCTION) throw new Error(`Failed to fetch promotions from database: ${error.message}`);
      console.warn('[storePersistence] Supabase promotions fetch error, using local dev cache:', error.message);
    } else if (data?.value) {
      cachedPromotions = { ...DEFAULT_PROMOTIONS, ...data.value };
      return cachedPromotions;
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }
  return cachedPromotions;
}

export async function saveStoredPromotions(promotions) {
  const merged = { ...cachedPromotions, ...promotions };

  if (supabaseAdmin) {
    const { error } = await supabaseAdmin.from('store_settings').upsert({
      key: 'promotions',
      value: merged,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Failed to persist promotions to database: ${error.message}`);
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }

  cachedPromotions = merged;
  safeWriteJson(PROMOTIONS_FILE, cachedPromotions);
  return cachedPromotions;
}

// ── 2b. Homepage Hero Settings (Per-Brand BEAR & SOW) ───────────────────────

const HOMEPAGE_HERO_FILE = path.join(DATA_DIR, 'homepage_hero.json');
const DEFAULT_HOMEPAGE_HERO = {
  bear: {
    heroImage: '/assets/hero/hero-bear.webp',
    mobileHeroImage: '',
    headlineLine1: 'BUILT FOR',
    headlineLine2: 'MORE.',
    description: 'Oversized gymwear by BEAR.',
    ctaLabel: 'Explore the Collection',
    showFeaturedProduct: true,
    featuredProductId: 'fc3e649c-6790-4043-8744-5c0d7e78fd06',
    featuredProductSlug: 'bear-essential-oversized-tee-mw84dy88',
    featuredProductName: 'Warrior Oversized Tee',
    featuredColour: 'Beige',
    productBoxImage: '/assets/hero/hero-box-bear.webp',
    captionOverride: '',
  },
  sow: {
    heroImage: '/assets/hero/hero-sow.webp',
    mobileHeroImage: '',
    headlineLine1: 'GOOD THINGS',
    headlineLine2: 'TAKE REPS.',
    description: 'Oversized gymwear from SOW.',
    ctaLabel: 'Explore the Collection',
    showFeaturedProduct: true,
    featuredProductId: 'a4cf7b65-e340-4468-bd4f-fc5c4c0a6493',
    featuredProductSlug: 'good-things-take-reps-oversized-tee',
    featuredProductName: 'Good Things Take Reps Oversized Tee',
    featuredColour: 'Sand Beige',
    productBoxImage: '/assets/hero/hero-box-sow.webp',
    captionOverride: '',
  },
};

let cachedHomepageHero = safeReadJson(HOMEPAGE_HERO_FILE, DEFAULT_HOMEPAGE_HERO);

function normalizeBrandHero(brand, raw = {}) {
  const def = DEFAULT_HOMEPAGE_HERO[brand];
  return {
    heroImage: typeof raw.heroImage === 'string' && raw.heroImage.trim() ? raw.heroImage.trim() : def.heroImage,
    mobileHeroImage: typeof raw.mobileHeroImage === 'string' ? raw.mobileHeroImage.trim() : def.mobileHeroImage,
    headlineLine1: typeof raw.headlineLine1 === 'string' ? raw.headlineLine1.trim() : def.headlineLine1,
    headlineLine2: typeof raw.headlineLine2 === 'string' ? raw.headlineLine2.trim() : def.headlineLine2,
    description: typeof raw.description === 'string' ? raw.description.trim() : def.description,
    ctaLabel: typeof raw.ctaLabel === 'string' && raw.ctaLabel.trim() ? raw.ctaLabel.trim() : def.ctaLabel,
    showFeaturedProduct: raw.showFeaturedProduct !== undefined ? Boolean(raw.showFeaturedProduct) : def.showFeaturedProduct,
    featuredProductId: typeof raw.featuredProductId === 'string' ? raw.featuredProductId.trim() : def.featuredProductId,
    featuredProductSlug: typeof raw.featuredProductSlug === 'string' ? raw.featuredProductSlug.trim() : def.featuredProductSlug,
    featuredProductName: typeof raw.featuredProductName === 'string' ? raw.featuredProductName.trim() : def.featuredProductName,
    featuredColour: typeof raw.featuredColour === 'string' ? raw.featuredColour.trim() : def.featuredColour,
    productBoxImage: typeof raw.productBoxImage === 'string' ? raw.productBoxImage.trim() : def.productBoxImage,
    captionOverride: typeof raw.captionOverride === 'string' ? raw.captionOverride.trim() : def.captionOverride,
  };
}

export async function fetchStoredHomepageHero() {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from('store_settings')
      .select('value')
      .eq('key', 'homepage_hero')
      .maybeSingle();
    if (error) {
      if (IS_PRODUCTION) throw new Error(`Failed to fetch homepage hero settings: ${error.message}`);
      console.warn('[storePersistence] Supabase homepage_hero fetch error, using local dev cache:', error.message);
    } else if (data?.value) {
      cachedHomepageHero = {
        bear: normalizeBrandHero('bear', data.value.bear),
        sow: normalizeBrandHero('sow', data.value.sow),
      };
      return cachedHomepageHero;
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }
  return {
    bear: normalizeBrandHero('bear', cachedHomepageHero.bear),
    sow: normalizeBrandHero('sow', cachedHomepageHero.sow),
  };
}

export async function saveStoredHomepageHero(heroPayload) {
  const current = await fetchStoredHomepageHero();
  const next = {
    bear: normalizeBrandHero('bear', { ...current.bear, ...(heroPayload?.bear || {}) }),
    sow: normalizeBrandHero('sow', { ...current.sow, ...(heroPayload?.sow || {}) }),
  };

  if (supabaseAdmin) {
    const { error } = await supabaseAdmin.from('store_settings').upsert({
      key: 'homepage_hero',
      value: next,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Failed to persist homepage hero settings: ${error.message}`);
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }

  cachedHomepageHero = next;
  safeWriteJson(HOMEPAGE_HERO_FILE, next);
  return next;
}

// ── 3. Store Settings ────────────────────────────────────────────────────────

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const DEFAULT_SETTINGS = {
  storeName: 'BEAR Performance Wear',
  store_name: 'BEAR Performance Wear',
  whatsappNumber: '919605210198',
  whatsapp_number: '919605210198',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  lowStockThreshold: 5,
  reservationExpiryMinutes: 120,
  freeShippingPanIndia: true,
  deliveryFee: 0,
};

let cachedSettings = safeReadJson(SETTINGS_FILE, DEFAULT_SETTINGS);

export function getStoredSettings() {
  return cachedSettings;
}

export async function fetchStoredSettings() {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from('store_settings')
      .select('value')
      .eq('key', 'settings')
      .maybeSingle();
    if (error) {
      if (IS_PRODUCTION) throw new Error(`Failed to fetch settings from database: ${error.message}`);
      console.warn('[storePersistence] Supabase settings fetch error, using local dev cache:', error.message);
    } else if (data?.value) {
      cachedSettings = { ...DEFAULT_SETTINGS, ...data.value };
      return cachedSettings;
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }
  return cachedSettings;
}

export async function saveStoredSettings(settings) {
  const current = await fetchStoredSettings();
  const name = settings.storeName || settings.store_name || current.storeName;
  const whatsapp = settings.whatsappNumber || settings.whatsapp_number || current.whatsappNumber;
  const merged = {
    ...current,
    ...settings,
    storeName: name,
    store_name: name,
    whatsappNumber: whatsapp,
    whatsapp_number: whatsapp,
  };

  if (supabaseAdmin) {
    const { error } = await supabaseAdmin.from('store_settings').upsert({
      key: 'settings',
      value: merged,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Failed to persist settings to database: ${error.message}`);
    }
  } else if (IS_PRODUCTION) {
    throw new Error('Database client unavailable in production');
  }

  cachedSettings = merged;
  safeWriteJson(SETTINGS_FILE, merged);
  return merged;
}

// ── 4. Notification Reads ────────────────────────────────────────────────────

const NOTIF_READS_FILE = path.join(DATA_DIR, 'notification_reads.json');

export function getReadNotificationIds() {
  return safeReadJson(NOTIF_READS_FILE, []);
}

export function saveReadNotificationIds(ids) {
  const current = getReadNotificationIds();
  const merged = Array.from(new Set([...current, ...(ids || [])]));
  safeWriteJson(NOTIF_READS_FILE, merged);
  return merged;
}

// ── 5. Product Reviews & Ratings (Persistent Storage via Supabase) ───────────

const REVIEWS_FILE = path.join(DATA_DIR, 'reviews.json');

const DEFAULT_REVIEWS = [];

let cachedReviews = safeReadJson(REVIEWS_FILE, DEFAULT_REVIEWS);

function normalizeReview(r) {
  const pId = resolveProductId(r.product_id || r.productId);
  const isPub = r.isPublished !== undefined ? Boolean(r.isPublished) : (r.is_published !== undefined ? Boolean(r.is_published) : true);
  const isVer = r.isVerified !== undefined ? Boolean(r.isVerified) : (r.is_verified !== undefined ? Boolean(r.is_verified) : false);
  return {
    id: r.id || crypto.randomUUID(),
    productId: pId,
    product_id: pId,
    productName: r.product_name || r.productName || 'BEAR Garment',
    product_name: r.product_name || r.productName || 'BEAR Garment',
    author: r.author || 'Anonymous',
    rating: Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5))),
    fit: r.fit || 'True to Size',
    title: r.title || '',
    comment: r.comment || '',
    isVerified: isVer,
    is_verified: isVer,
    isPublished: isPub,
    is_published: isPub,
    createdAt: r.created_at || r.createdAt || new Date().toISOString(),
    created_at: r.created_at || r.createdAt || new Date().toISOString(),
    updatedAt: r.updated_at || r.updatedAt || new Date().toISOString(),
    updated_at: r.updated_at || r.updatedAt || new Date().toISOString(),
  };
}

function toReviewRow(r) {
  const norm = normalizeReview(r);
  return {
    id: norm.id,
    product_id: norm.productId,
    product_name: norm.productName,
    author: norm.author,
    rating: norm.rating,
    fit: norm.fit,
    title: norm.title,
    comment: norm.comment,
    is_verified: norm.isVerified,
    is_published: norm.isPublished,
    created_at: norm.createdAt,
    updated_at: norm.updatedAt,
  };
}

export function getStoredReviews(filters = {}) {
  const list = cachedReviews.filter((r) => {
    if (filters.productId) {
      const targetPid = resolveProductId(filters.productId);
      if (r.productId !== targetPid && r.productId !== filters.productId) return false;
    }
    if (filters.rating && r.rating !== Number(filters.rating)) return false;
    if (filters.isPublished !== undefined && r.isPublished !== filters.isPublished) return false;
    if (filters.isVerified !== undefined && r.isVerified !== filters.isVerified) return false;
    if (filters.fit) {
      const targetFit = filters.fit.toLowerCase();
      if (!r.fit || !r.fit.toLowerCase().includes(targetFit)) return false;
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      const match =
        (r.author && r.author.toLowerCase().includes(q)) ||
        (r.title && r.title.toLowerCase().includes(q)) ||
        (r.comment && r.comment.toLowerCase().includes(q)) ||
        (r.productName && r.productName.toLowerCase().includes(q));
      if (!match) return false;
    }
    return true;
  });

  const sort = filters.sort || 'newest';
  if (sort === 'highest_rating') {
    list.sort((a, b) => b.rating - a.rating || new Date(b.createdAt) - new Date(a.createdAt));
  } else if (sort === 'lowest_rating') {
    list.sort((a, b) => a.rating - b.rating || new Date(b.createdAt) - new Date(a.createdAt));
  } else {
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  return list;
}

export function createStoredReview(data) {
  const pId = resolveProductId(data.productId);
  const newReview = normalizeReview({
    ...data,
    id: data.id || crypto.randomUUID(),
    productId: pId,
  });

  cachedReviews.unshift(newReview);
  safeWriteJson(REVIEWS_FILE, cachedReviews);

  if (supabaseAdmin) {
    (async () => {
      try {
        await supabaseAdmin.from('reviews').insert(toReviewRow(newReview));
      } catch (err) {
        console.error('[storePersistence] Supabase review insert error:', err.message);
      }
    })();
  }

  return newReview;
}

export function updateStoredReview(id, updates) {
  const idx = cachedReviews.findIndex((r) => r.id === id);
  if (idx === -1) return null;

  const current = cachedReviews[idx];
  const isPub = updates.isPublished !== undefined ? Boolean(updates.isPublished) : (updates.is_published !== undefined ? Boolean(updates.is_published) : current.isPublished);
  const isVer = updates.isVerified !== undefined ? Boolean(updates.isVerified) : (updates.is_verified !== undefined ? Boolean(updates.is_verified) : current.isVerified);

  const updated = {
    ...current,
    ...updates,
    isPublished: isPub,
    is_published: isPub,
    isVerified: isVer,
    is_verified: isVer,
    updatedAt: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (updates.rating !== undefined) {
    updated.rating = Math.max(1, Math.min(5, Math.round(Number(updates.rating))));
  }
  if (updates.productId || updates.product_id) {
    const pId = resolveProductId(updates.productId || updates.product_id);
    updated.productId = pId;
    updated.product_id = pId;
  }

  cachedReviews[idx] = updated;
  safeWriteJson(REVIEWS_FILE, cachedReviews);

  if (supabaseAdmin) {
    (async () => {
      try {
        await supabaseAdmin.from('reviews').update(toReviewRow(updated)).eq('id', id);
      } catch (err) {
        console.error('[storePersistence] Supabase review update error:', err.message);
      }
    })();
  }

  return updated;
}

export function deleteStoredReview(id) {
  const idx = cachedReviews.findIndex((r) => r.id === id);
  if (idx === -1) return false;

  cachedReviews.splice(idx, 1);
  safeWriteJson(REVIEWS_FILE, cachedReviews);

  if (supabaseAdmin) {
    (async () => {
      try {
        await supabaseAdmin.from('reviews').delete().eq('id', id);
      } catch (err) {
        console.error('[storePersistence] Supabase review delete error:', err.message);
      }
    })();
  }

  return true;
}

export function calculateStoredReviewMetrics(reviews = []) {
  if (!reviews || reviews.length === 0) {
    return {
      averageRating: '5.0',
      totalCount: 0,
      fitSentiment: '100% of buyers say "True to Size"',
      trueToSizePercent: 100,
      breakdown: [
        { stars: 5, count: 0, pct: 100 },
        { stars: 4, count: 0, pct: 0 },
        { stars: 3, count: 0, pct: 0 },
        { stars: 2, count: 0, pct: 0 },
        { stars: 1, count: 0, pct: 0 },
      ],
    };
  }

  const total = reviews.length;
  const sumRating = reviews.reduce((acc, r) => acc + (Number(r.rating) || 5), 0);
  const avg = (sumRating / total).toFixed(1);

  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let trueToSizeCount = 0;

  reviews.forEach((r) => {
    const star = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5)));
    counts[star] = (counts[star] || 0) + 1;
    if (r.fit === 'True to Size' || !r.fit) {
      trueToSizeCount++;
    }
  });

  const breakdown = [5, 4, 3, 2, 1].map((stars) => {
    const count = counts[stars] || 0;
    const pct = Math.round((count / total) * 100);
    return { stars, count, pct };
  });

  const trueToSizePct = Math.round((trueToSizeCount / total) * 100);

  return {
    averageRating: avg,
    totalCount: total,
    fitSentiment: `${trueToSizePct}% of buyers say "True to Size"`,
    trueToSizePercent: trueToSizePct,
    breakdown,
  };
}

// ── One-Time Supabase Sync & Auto-Migration Fallback ─────────────────────────

export async function syncFromSupabase() {
  if (!supabaseAdmin) return;

  try {
    // 1. Sync Coupons
    const { data: dbCoupons, error: couponErr } = await supabaseAdmin
      .from('coupons')
      .select('*')
      .order('created_at', { ascending: false });

    if (!couponErr && Array.isArray(dbCoupons)) {
      if (dbCoupons.length > 0) {
        cachedCoupons = dbCoupons.map(normalizeCoupon);
      } else if (!IS_PRODUCTION && cachedCoupons.length > 0) {
        const rows = cachedCoupons.map(toCouponRow);
        await supabaseAdmin.from('coupons').insert(rows);
      } else {
        cachedCoupons = [];
      }
    }

    // 2. Sync Store Settings (Promotions & General Settings)
    const { data: dbSettings, error: settingsErr } = await supabaseAdmin
      .from('store_settings')
      .select('*');

    if (!settingsErr && Array.isArray(dbSettings)) {
      const promoRow = dbSettings.find((s) => s.key === 'promotions');
      if (promoRow?.value) {
        cachedPromotions = { ...cachedPromotions, ...promoRow.value };
      } else if (!IS_PRODUCTION) {
        // Development-only fallback
        await supabaseAdmin.from('store_settings').upsert({
          key: 'promotions',
          value: cachedPromotions,
          updated_at: new Date().toISOString(),
        });
      }

      const generalRow = dbSettings.find((s) => s.key === 'settings');
      if (generalRow?.value) {
        cachedSettings = { ...cachedSettings, ...generalRow.value };
      } else if (!IS_PRODUCTION) {
        // Development-only fallback
        await supabaseAdmin.from('store_settings').upsert({
          key: 'settings',
          value: cachedSettings,
          updated_at: new Date().toISOString(),
        });
      }
    }

    // 3. Sync Reviews
    const { data: dbReviews, error: reviewErr } = await supabaseAdmin
      .from('reviews')
      .select('*')
      .order('created_at', { ascending: false });

    if (!reviewErr && Array.isArray(dbReviews)) {
      if (dbReviews.length > 0) {
        cachedReviews = dbReviews.map(normalizeReview);
      } else if (!IS_PRODUCTION && cachedReviews.length > 0) {
        const rows = cachedReviews.map(toReviewRow);
        await supabaseAdmin.from('reviews').insert(rows);
      } else {
        cachedReviews = [];
      }
    }
  } catch (err) {
    console.warn('[storePersistence] Initial Supabase synchronization notice:', err.message);
  }
}

// Background sync on server startup
syncFromSupabase().catch(() => {});
