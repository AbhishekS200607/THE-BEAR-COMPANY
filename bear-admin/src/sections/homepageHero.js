import { getHomepageHero, saveHomepageHero, getProducts, uploadProductImage } from '../services/adminService.js';
import { compressImageToWebP } from '../utils/imageCompressor.js';
import { spinner, showToast } from '../helpers.js';
import { getIcon } from '../utils/icons.js';

const STOREFRONT_ORIGIN = 'https://the-bear-company.vercel.app';

function escapeHtml(val) {
  return String(val || '').replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function getProductEffectiveStatus(p) {
  if (!p) return { label: 'Unavailable', available: false };
  const mode = p.sellingMode || p.selling_mode || 'regular';
  if (!p.isActive && !p.is_active) return { label: 'Archived (hidden on storefront)', available: false };
  if (mode === 'coming_soon') return { label: 'Coming Soon', available: true };
  if (mode === 'preorder') return { label: 'Preorder', available: true };
  if (mode === 'stockout') return { label: 'Out of stock', available: true };
  const variants = Array.isArray(p.variants) ? p.variants : [];
  const totalSellable = variants.reduce((s, v) => s + Math.max(0, Number(v.quantityAvailable ?? 0) - Number(v.quantityReserved ?? 0)), 0);
  return { label: totalSellable > 0 ? 'In Stock' : 'Out of stock', available: true };
}

function getColoursForProduct(p) {
  if (!p) return [];
  const set = new Set();
  (p.variants || []).forEach((v) => {
    const c = v.colourName || v.colour_name || v.colour;
    if (c) set.add(c);
  });
  return Array.from(set);
}

function getPrimaryImageForProduct(p) {
  if (!p) return '';
  if (Array.isArray(p.images) && p.images[0]) {
    return typeof p.images[0] === 'string' ? p.images[0] : (p.images[0].image_url || '');
  }
  return p.primaryImage || '';
}

function resolvePreviewImgUrl(url) {
  if (!url) return '';
  if (url.startsWith('http') || url.startsWith('data:')) return url;
  if (url.startsWith('/')) return `${STOREFRONT_ORIGIN}${url}`;
  return url;
}

export async function renderHomepageHero(container) {
  container.innerHTML = spinner();

  const [heroRes, prodRes] = await Promise.all([getHomepageHero(), getProducts()]);
  if (heroRes._error) {
    container.innerHTML = `
      <div class="card" style="padding:40px;text-align:center;">
        <p style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:700;color:var(--text-main);margin-bottom:6px;">Error Loading Homepage Hero</p>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:20px;">${escapeHtml(heroRes._error)}</p>
        <button id="hh-retry-btn" class="admin-btn primary">Retry</button>
      </div>
    `;
    container.querySelector('#hh-retry-btn')?.addEventListener('click', () => renderHomepageHero(container));
    return;
  }

  const state = {
    bear: { ...(heroRes.hero?.bear || {}) },
    sow: { ...(heroRes.hero?.sow || {}) },
  };
  const allProducts = prodRes.products || [];
  let activeBrand = 'bear';
  let productSearch = '';
  let previewDevice = 'desktop';

  function findSelectedProduct(bState) {
    return (
      allProducts.find((p) => bState.featuredProductId && p.id === bState.featuredProductId) ||
      allProducts.find((p) => bState.featuredProductSlug && p.slug === bState.featuredProductSlug) ||
      null
    );
  }

  async function handleImageUpload(file, field, maxW, maxH) {
    try {
      const compressed = await compressImageToWebP(file, { maxWidth: maxW, maxHeight: maxH, quality: 0.85 });
      const uploaded = await uploadProductImage(compressed.base64, compressed.filename || `hero-${activeBrand}-${field}.webp`);
      const url = uploaded?.url || uploaded?.publicUrl || '';
      if (!url) throw new Error('Upload succeeded without image URL.');
      state[activeBrand][field] = url;
      showToast('Image uploaded in WebP format.', 'success');
      render();
    } catch (err) {
      showToast(err.message || 'Image upload failed', 'error');
    }
  }

  function render() {
    const b = state[activeBrand];
    const brandProducts = allProducts.filter((p) => (p.mode || 'bear') === activeBrand && (p.isActive !== false && p.is_active !== false));
    const filteredProducts = brandProducts.filter((p) => {
      if (!productSearch.trim()) return true;
      const q = productSearch.toLowerCase();
      return p.name?.toLowerCase().includes(q) || p.slug?.toLowerCase().includes(q);
    });

    const selectedProd = findSelectedProduct(b);
    const colours = getColoursForProduct(selectedProd);
    if (selectedProd && !b.featuredColour && colours[0]) {
      b.featuredColour = colours[0];
    }
    const prodStatus = getProductEffectiveStatus(selectedProd);
    const destLink = selectedProd
      ? `#product/${selectedProd.slug}${b.featuredColour ? `?colour=${encodeURIComponent(b.featuredColour)}` : ''}`
      : '#collection';

    const previewBg = resolvePreviewImgUrl((previewDevice === 'mobile' && b.mobileHeroImage) ? b.mobileHeroImage : b.heroImage);
    const previewBoxImg = resolvePreviewImgUrl(b.productBoxImage || getPrimaryImageForProduct(selectedProd));
    const previewBoxTitle = b.captionOverride || selectedProd?.name || b.featuredProductName || 'Featured Product';
    const previewBoxStatus = selectedProd ? prodStatus.label : 'Unavailable';

    container.innerHTML = `
      <div class="section-header">
        <div>
          <p class="section-title">Homepage Hero</p>
          <p class="section-subtitle">Manage the BEAR and SOW campaign hero imagery, copy, CTA, and featured product box</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <div style="display:flex;border:1px solid var(--border-subtle);border-radius:8px;overflow:hidden;background:var(--bg-surface);">
            <button type="button" id="hh-tab-bear" class="admin-btn ${activeBrand === 'bear' ? 'primary' : ''}" style="border:none;border-radius:0;">BEAR</button>
            <button type="button" id="hh-tab-sow" class="admin-btn ${activeBrand === 'sow' ? 'primary' : ''}" style="border:none;border-radius:0;">SOW</button>
          </div>
          <button type="button" id="hh-publish-btn" class="admin-btn primary">Publish Hero</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.1fr 0.9fr;gap:20px;align-items:start;">
        <!-- LEFT: Form Controls -->
        <div style="display:flex;flex-direction:column;gap:16px;">
          <!-- Campaign Images -->
          <div class="card" style="padding:18px;">
            <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);margin-bottom:12px;">
              ${activeBrand.toUpperCase()} Campaign Imagery
            </p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Hero Image (Desktop / Default)</label>
                <input id="hh-hero-url" type="text" class="admin-input" value="${escapeHtml(b.heroImage)}" placeholder="/assets/hero/hero-${activeBrand}.webp" />
                <div style="display:flex;gap:6px;margin-top:6px;">
                  <label class="admin-btn" style="font-size:11px;padding:5px 10px;cursor:pointer;">
                    Upload WebP
                    <input id="hh-hero-file" type="file" accept="image/*" style="display:none;" />
                  </label>
                </div>
              </div>
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Mobile Hero Image (Optional)</label>
                <input id="hh-mobile-url" type="text" class="admin-input" value="${escapeHtml(b.mobileHeroImage)}" placeholder="Blank = use main hero image" />
                <div style="display:flex;gap:6px;margin-top:6px;">
                  <label class="admin-btn" style="font-size:11px;padding:5px 10px;cursor:pointer;">
                    Upload Portrait
                    <input id="hh-mobile-file" type="file" accept="image/*" style="display:none;" />
                  </label>
                  ${b.mobileHeroImage ? `<button type="button" id="hh-clear-mobile" class="admin-btn" style="font-size:11px;padding:5px 10px;">Clear</button>` : ''}
                </div>
              </div>
            </div>
          </div>

          <!-- Headline, Description, CTA -->
          <div class="card" style="padding:18px;">
            <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);margin-bottom:12px;">
              Headline, Description &amp; CTA
            </p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px;">
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Headline Line 1</label>
                <input id="hh-h1" type="text" class="admin-input" value="${escapeHtml(b.headlineLine1)}" />
              </div>
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Headline Line 2</label>
                <input id="hh-h2" type="text" class="admin-input" value="${escapeHtml(b.headlineLine2)}" />
              </div>
            </div>
            <div style="margin-bottom:12px;">
              <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Description</label>
              <input id="hh-desc" type="text" class="admin-input" value="${escapeHtml(b.description)}" />
            </div>
            <div>
              <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Collection Button Label</label>
              <input id="hh-cta" type="text" class="admin-input" value="${escapeHtml(b.ctaLabel)}" />
            </div>
          </div>

          <!-- Featured Product Box -->
          <div class="card" style="padding:18px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
              <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);">
                Featured Product Box
              </p>
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-main);cursor:pointer;">
                <input id="hh-show-box" type="checkbox" ${b.showFeaturedProduct ? 'checked' : ''} />
                <span>Show featured product</span>
              </label>
            </div>

            <div style="margin-bottom:10px;">
              <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Search Active ${activeBrand.toUpperCase()} Products</label>
              <input id="hh-prod-search" type="text" class="admin-input" value="${escapeHtml(productSearch)}" placeholder="Filter by product name or slug..." />
            </div>

            <div style="display:grid;grid-template-columns:1.3fr 0.7fr;gap:12px;margin-bottom:12px;">
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Featured Product</label>
                <select id="hh-prod-select" class="admin-select">
                  <option value="">— Select active ${activeBrand.toUpperCase()} product —</option>
                  ${filteredProducts.map((p) => `<option value="${p.id}" ${selectedProd?.id === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Featured Colour</label>
                <select id="hh-colour-select" class="admin-select">
                  ${colours.length > 0
                    ? colours.map((c) => `<option value="${escapeHtml(c)}" ${b.featuredColour === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')
                    : `<option value="${escapeHtml(b.featuredColour)}">${escapeHtml(b.featuredColour || 'Default')}</option>`}
                </select>
              </div>
            </div>

            <!-- Live Product Metadata Preview & Edit Link -->
            <div style="padding:10px 12px;background:#FAFAFA;border:1px solid var(--border-subtle);border-radius:8px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div style="font-size:12px;line-height:1.45;">
                <p style="font-weight:600;color:var(--text-main);">
                  ${selectedProd ? escapeHtml(selectedProd.name) : `No active product matched (${escapeHtml(b.featuredProductName || 'Unassigned')})`}
                </p>
                <p style="color:var(--text-secondary);font-size:11px;">
                  Availability: <strong>${escapeHtml(previewBoxStatus)}</strong> &bull; Link: <code>${escapeHtml(destLink)}</code>
                </p>
              </div>
              ${selectedProd ? `<button type="button" id="hh-edit-product-btn" class="admin-btn" style="font-size:11px;padding:5px 10px;white-space:nowrap;">Edit product</button>` : ''}
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Product Box Image (Square)</label>
                <input id="hh-box-url" type="text" class="admin-input" value="${escapeHtml(b.productBoxImage)}" placeholder="Blank = use colour's product image" />
                <div style="display:flex;gap:6px;margin-top:6px;">
                  <label class="admin-btn" style="font-size:11px;padding:5px 10px;cursor:pointer;">
                    Upload Square Photo
                    <input id="hh-box-file" type="file" accept="image/*" style="display:none;" />
                  </label>
                  ${b.productBoxImage ? `<button type="button" id="hh-clear-box-img" class="admin-btn" style="font-size:11px;padding:5px 10px;">Use Product Image</button>` : ''}
                </div>
              </div>
              <div>
                <label style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:4px;text-transform:uppercase;font-weight:600;">Optional Caption Override</label>
                <input id="hh-caption-override" type="text" class="admin-input" value="${escapeHtml(b.captionOverride)}" placeholder="Blank = use live product name" />
              </div>
            </div>
          </div>
        </div>

        <!-- RIGHT: Live Desktop & Mobile Preview -->
        <div class="card" style="padding:18px;position:sticky;top:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <p style="font-family:'Space Grotesk',sans-serif;font-size:14px;font-weight:700;color:var(--text-main);">
              Live Preview (${activeBrand.toUpperCase()})
            </p>
            <div style="display:flex;gap:6px;">
              <button type="button" id="hh-prev-desktop" class="admin-btn ${previewDevice === 'desktop' ? 'primary' : ''}" style="font-size:11px;padding:4px 10px;">Desktop</button>
              <button type="button" id="hh-prev-mobile" class="admin-btn ${previewDevice === 'mobile' ? 'primary' : ''}" style="font-size:11px;padding:4px 10px;">Mobile (390px)</button>
            </div>
          </div>

          <div style="position:relative;overflow:hidden;border-radius:12px;border:1px solid var(--border-subtle);background:#DDD3C7;${previewDevice === 'mobile' ? 'width:320px;height:460px;margin:0 auto;' : 'width:100%;height:340px;'}">
            ${previewBg ? `<img src="${escapeHtml(previewBg)}" alt="Hero Preview" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 14%;" />` : ''}
            <div style="position:absolute;inset:0;background:linear-gradient(to right, rgba(221,211,199,0.55) 0%, rgba(221,211,199,0.12) 45%, rgba(221,211,199,0) 65%);"></div>
            <div style="position:relative;z-index:2;height:100%;padding:20px;display:flex;${previewDevice === 'mobile' ? 'flex-direction:column;justify-content:space-between;' : 'align-items:center;justify-content:space-between;'}">
              <div>
                <div style="font-family:'Space Grotesk',sans-serif;font-weight:900;font-size:${previewDevice === 'mobile' ? '26px' : '34px'};line-height:0.92;color:#111111;text-transform:uppercase;">
                  <div>${escapeHtml(b.headlineLine1)}</div>
                  <div>${escapeHtml(b.headlineLine2)}</div>
                </div>
                <p style="font-size:12px;color:#1F1D1B;margin:8px 0 12px 0;">${escapeHtml(b.description)}</p>
                <span style="display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:999px;background:#111111;color:#fff;font-size:11px;font-weight:700;">
                  ${escapeHtml(b.ctaLabel)} &rarr;
                </span>
              </div>

              ${b.showFeaturedProduct && selectedProd ? `
                <div style="${previewDevice === 'mobile' ? 'align-self:flex-end;width:96px;' : 'width:118px;align-self:flex-end;'}">
                  <div style="width:100%;aspect-ratio:1/1;border-radius:10px;border:1px solid rgba(0,0,0,0.35);background:#E8DFD5;overflow:hidden;display:flex;align-items:center;justify-content:center;padding:4px;">
                    ${previewBoxImg ? `<img src="${escapeHtml(previewBoxImg)}" alt="" style="width:100%;height:100%;object-fit:contain;" />` : ''}
                  </div>
                  <p style="font-size:11px;font-weight:700;color:#111;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(previewBoxTitle)}</p>
                  <p style="font-size:10px;color:#4A433C;">${escapeHtml(previewBoxStatus)}</p>
                </div>
              ` : `
                <div style="align-self:flex-end;font-size:10px;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,0.8);color:#444;">
                  ${b.showFeaturedProduct ? 'Box hidden (no active product)' : 'Box toggled off'}
                </div>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    // Bind events
    container.querySelector('#hh-tab-bear')?.addEventListener('click', () => { activeBrand = 'bear'; productSearch = ''; render(); });
    container.querySelector('#hh-tab-sow')?.addEventListener('click', () => { activeBrand = 'sow'; productSearch = ''; render(); });
    container.querySelector('#hh-prev-desktop')?.addEventListener('click', () => { previewDevice = 'desktop'; render(); });
    container.querySelector('#hh-prev-mobile')?.addEventListener('click', () => { previewDevice = 'mobile'; render(); });

    container.querySelector('#hh-hero-url')?.addEventListener('change', (e) => { state[activeBrand].heroImage = e.target.value.trim(); render(); });
    container.querySelector('#hh-mobile-url')?.addEventListener('change', (e) => { state[activeBrand].mobileHeroImage = e.target.value.trim(); render(); });
    container.querySelector('#hh-clear-mobile')?.addEventListener('click', () => { state[activeBrand].mobileHeroImage = ''; render(); });
    container.querySelector('#hh-h1')?.addEventListener('input', (e) => { state[activeBrand].headlineLine1 = e.target.value; });
    container.querySelector('#hh-h2')?.addEventListener('input', (e) => { state[activeBrand].headlineLine2 = e.target.value; });
    container.querySelector('#hh-desc')?.addEventListener('input', (e) => { state[activeBrand].description = e.target.value; });
    container.querySelector('#hh-cta')?.addEventListener('input', (e) => { state[activeBrand].ctaLabel = e.target.value; });
    container.querySelector('#hh-show-box')?.addEventListener('change', (e) => { state[activeBrand].showFeaturedProduct = e.target.checked; render(); });

    container.querySelector('#hh-prod-search')?.addEventListener('input', (e) => {
      productSearch = e.target.value;
      render();
      const inp = container.querySelector('#hh-prod-search');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    container.querySelector('#hh-prod-select')?.addEventListener('change', (e) => {
      const pid = e.target.value;
      const prod = allProducts.find((p) => p.id === pid);
      state[activeBrand].featuredProductId = pid;
      state[activeBrand].featuredProductSlug = prod?.slug || '';
      state[activeBrand].featuredProductName = prod?.name || '';
      const cols = getColoursForProduct(prod);
      state[activeBrand].featuredColour = cols[0] || '';
      render();
    });

    container.querySelector('#hh-colour-select')?.addEventListener('change', (e) => {
      state[activeBrand].featuredColour = e.target.value;
      render();
    });

    container.querySelector('#hh-box-url')?.addEventListener('change', (e) => { state[activeBrand].productBoxImage = e.target.value.trim(); render(); });
    container.querySelector('#hh-clear-box-img')?.addEventListener('click', () => { state[activeBrand].productBoxImage = ''; render(); });
    container.querySelector('#hh-caption-override')?.addEventListener('input', (e) => { state[activeBrand].captionOverride = e.target.value; });

    container.querySelector('#hh-hero-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleImageUpload(f, 'heroImage', 1920, 1400);
    });
    container.querySelector('#hh-mobile-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleImageUpload(f, 'mobileHeroImage', 1080, 1600);
    });
    container.querySelector('#hh-box-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleImageUpload(f, 'productBoxImage', 800, 800);
    });

    container.querySelector('#hh-edit-product-btn')?.addEventListener('click', () => {
      if (selectedProd && typeof window.__navigateAdmin === 'function') {
        window.__navigateAdmin('products', { editProductId: selectedProd.id });
      } else {
        window.location.hash = '#products';
      }
    });

    container.querySelector('#hh-publish-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Publishing...';
      try {
        await saveHomepageHero(state);
        showToast('Homepage Hero published successfully.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to publish Homepage Hero', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Publish Hero';
      }
    });
  }

  render();
}
