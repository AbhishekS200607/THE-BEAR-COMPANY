import { supabaseAdmin } from '../config/supabase.js';

// In-Memory Catalog Cache for fast responses (kept short so selling-mode changes propagate immediately)
const catalogCache = new Map();
const CATALOG_CACHE_TTL_MS = 5 * 1000; // 5 seconds
const PRODUCT_SLUG_CACHE_TTL_MS = 5 * 1000; // 5 seconds

export function clearProductCatalogCache() {
  catalogCache.clear();
}

export async function getProducts({ mode, category, search, limit = 50 }) {
  const cacheKey = `list:${mode || ''}:${category || ''}:${search || ''}:${limit}`;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CATALOG_CACHE_TTL_MS) {
    return cached.data;
  }

  let query = supabaseAdmin
    .from('products')
    .select(`
      id,
      slug,
      mode,
      name,
      category_name,
      price_paise,
      compare_at_price_paise,
      description,
      fit_details,
      fabric_details,
      care_instructions,
      delivery_info,
      is_featured,
      is_bestseller,
      is_new,
      is_active,
      selling_mode,
      coming_soon_launch_date,
      preorder_closing_date,
      preorder_dispatch_window,
      created_at,
      product_images (
        id,
        image_url,
        alt_text,
        is_primary,
        display_order
      ),
      product_variants (
        id,
        sku,
        colour_name,
        colour_hex,
        size,
        price_override_paise,
        preorder_enabled,
        preorder_limit,
        preorder_reserved,
        inventory (
          quantity_available,
          quantity_reserved
        )
      )
    `)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (mode) {
    query = query.eq('mode', mode.toLowerCase());
  }

  if (category && category !== 'all') {
    query = query.ilike('category_name', `%${category}%`);
  }

  if (search) {
    query = query.or(`name.ilike.%${search}%,description.ilike.%${search}%`);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch products: ${error.message}`);
  }

  // Fetch genuine published review aggregates per product
  const reviewStats = new Map();
  const productIds = (data || []).map((p) => p.id);
  if (productIds.length > 0) {
    const { data: revRows } = await supabaseAdmin
      .from('reviews')
      .select('product_id, rating')
      .in('product_id', productIds)
      .eq('is_published', true);
    for (const r of revRows || []) {
      const cur = reviewStats.get(r.product_id) || { sum: 0, count: 0 };
      cur.sum += Number(r.rating || 0);
      cur.count += 1;
      reviewStats.set(r.product_id, cur);
    }
  }

  const result = (data || []).map((p) => {
    const stat = reviewStats.get(p.id);
    const formatted = formatProductResponse(p);
    formatted.reviewCount = stat ? stat.count : 0;
    formatted.rating = stat && stat.count > 0 ? Number((stat.sum / stat.count).toFixed(1)) : null;
    return formatted;
  });
  catalogCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

export async function getProductBySlug(slugOrId) {
  const cacheKey = `slug:${slugOrId}`;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < PRODUCT_SLUG_CACHE_TTL_MS) {
    return cached.data;
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slugOrId);

  let query = supabaseAdmin
    .from('products')
    .select(`
      id,
      slug,
      mode,
      name,
      category_name,
      price_paise,
      compare_at_price_paise,
      description,
      fit_details,
      fabric_details,
      care_instructions,
      delivery_info,
      is_featured,
      is_bestseller,
      is_new,
      is_active,
      selling_mode,
      coming_soon_launch_date,
      preorder_closing_date,
      preorder_dispatch_window,
      created_at,
      product_images (
        id,
        image_url,
        alt_text,
        is_primary,
        display_order
      ),
      product_variants (
        id,
        sku,
        colour_name,
        colour_hex,
        size,
        price_override_paise,
        preorder_enabled,
        preorder_limit,
        preorder_reserved,
        inventory (
          quantity_available,
          quantity_reserved
        )
      )
    `)
    .eq('is_active', true);

  if (isUuid) {
    query = query.or(`id.eq.${slugOrId},slug.eq.${slugOrId}`);
  } else {
    query = query.eq('slug', slugOrId);
  }

  const { data, error } = await query.maybeSingle();

  if (error || !data) {
    const err = new Error('Product not found');
    err.statusCode = 404;
    err.isPublic = true;
    throw err;
  }

  const { data: revRows } = await supabaseAdmin
    .from('reviews')
    .select('rating')
    .eq('product_id', data.id)
    .eq('is_published', true);
  const count = (revRows || []).length;
  const avg = count > 0
    ? Number(((revRows || []).reduce((s, r) => s + Number(r.rating || 0), 0) / count).toFixed(1))
    : null;

  const result = formatProductResponse(data);
  result.reviewCount = count;
  result.rating = avg;
  catalogCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

function formatProductResponse(p) {
  // Extract and sort images
  const images = (p.product_images || [])
    .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.display_order - b.display_order)
    .map((img) => img.image_url);

  // Group unique colors
  const colourMap = new Map();
  (p.product_variants || []).forEach((v) => {
    if (!colourMap.has(v.colour_name)) {
      colourMap.set(v.colour_name, {
        id: v.colour_name.toLowerCase().replace(/\s+/g, '-'),
        name: v.colour_name,
        hex: v.colour_hex,
      });
    }
  });

  const coloursList = Array.from(colourMap.values());

  // Map images to specific colours using [ColourName] / (ColourName) tag in alt_text
  const imagesByColour = {};
  const primaryImageByColour = {};
  const sortedImageRows = (p.product_images || [])
    .slice()
    .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.display_order - b.display_order);

  for (const c of coloursList) {
    const cLower = c.name.toLowerCase();
    const matched = sortedImageRows.filter((row) => {
      const alt = String(row.alt_text || '').toLowerCase();
      if (!alt) return false;
      const bracketMatch = alt.match(/^\[([^\]]+)\]/);
      if (bracketMatch) {
        return bracketMatch[1].trim().toLowerCase() === cLower;
      }
      return alt.includes(`(${cLower})`) || alt.includes(`[${cLower}]`);
    });
    const urls = matched.length > 0 ? matched.map((r) => r.image_url) : images;
    imagesByColour[c.name] = urls;
    primaryImageByColour[c.name] = urls[0] || images[0] || '';
  }

  const sellingMode = p.selling_mode || 'regular';
  const todayStr = new Date().toISOString().slice(0, 10);
  const preorderClosed = Boolean(p.preorder_closing_date && p.preorder_closing_date < todayStr);

  // Extract all variants with selling-mode-aware availability
  const variants = (p.product_variants || []).map((v) => {
    const inv = v.inventory && v.inventory[0] ? v.inventory[0] : v.inventory;
    const availableUnreserved = inv ? Math.max(0, inv.quantity_available - inv.quantity_reserved) : 0;
    const preorderEnabled = v.preorder_enabled !== false;
    const preorderLimit = typeof v.preorder_limit === 'number' ? v.preorder_limit : null;
    const preorderReserved = Number(v.preorder_reserved || 0);
    const preorderRemaining = preorderLimit !== null ? Math.max(0, preorderLimit - preorderReserved) : null;

    let available = false;
    if (p.is_active) {
      if (sellingMode === 'regular') {
        available = availableUnreserved > 0;
      } else if (sellingMode === 'preorder') {
        available = !preorderClosed && preorderEnabled && (preorderRemaining === null || preorderRemaining > 0);
      }
    }

    return {
      variantId: v.id,
      sku: v.sku,
      size: v.size,
      colour: v.colour_name,
      availableStock: availableUnreserved,
      preorderEnabled,
      preorderLimit,
      preorderReserved,
      preorderRemaining,
      available,
    };
  });

  const hasAvailableVariant = variants.some((v) => v.available);
  const isComingSoon = sellingMode === 'coming_soon';
  const isPreorder = sellingMode === 'preorder';
  const isStockout = sellingMode === 'stockout' || (sellingMode === 'regular' && !hasAvailableVariant);
  const effectiveStatus = !p.is_active
    ? 'archived'
    : isComingSoon
      ? 'coming_soon'
      : isPreorder
        ? 'preorder'
        : isStockout
          ? 'stockout'
          : 'in_stock';

  // Deduplicate sizes — one entry per unique size (S, M, L, XL, XXL) in canonical order
  const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  const sizeMap = new Map();
  variants.forEach((v) => {
    if (!sizeMap.has(v.size)) {
      sizeMap.set(v.size, {
        size: v.size,
        variantId: v.variantId,
        available: v.available,
      });
    } else if (v.available) {
      sizeMap.get(v.size).available = true;
    }
  });

  const sizes = Array.from(sizeMap.values()).sort((a, b) => {
    const idxA = SIZE_ORDER.indexOf(a.size);
    const idxB = SIZE_ORDER.indexOf(b.size);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.size.localeCompare(b.size);
  });

  return {
    id: p.id,
    slug: p.slug,
    mode: p.mode,
    name: p.name,
    category: p.category_name,
    price: p.price_paise / 100,
    compareAtPrice: p.compare_at_price_paise ? p.compare_at_price_paise / 100 : null,
    description: p.description,
    fit: p.fit_details,
    fitDetails: p.fit_details,
    fit_details: p.fit_details,
    fabric: p.fabric_details,
    fabricDetails: p.fabric_details,
    fabric_details: p.fabric_details,
    care: p.care_instructions,
    careInstructions: p.care_instructions,
    care_instructions: p.care_instructions,
    delivery: p.delivery_info,
    deliveryInfo: p.delivery_info,
    delivery_info: p.delivery_info,
    featured: p.is_featured,
    bestseller: p.is_bestseller,
    new: p.is_new,
    createdAt: p.created_at,
    created_at: p.created_at,
    images,
    imagesByColour,
    primaryImageByColour,
    sellingMode,
    effectiveStatus,
    isComingSoon,
    isPreorder,
    isStockout,
    comingSoonLaunchDate: p.coming_soon_launch_date || null,
    preorderClosingDate: p.preorder_closing_date || null,
    preorderDispatchWindow: p.preorder_dispatch_window || null,
    colours: coloursList,
    sizes,
    variants,
  };
}

