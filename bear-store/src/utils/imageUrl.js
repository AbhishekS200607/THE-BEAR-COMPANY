/**
 * BEAR Store — Responsive Image URL & Srcset Helper
 * Serves smaller image derivatives on mobile and thumbnails while preserving original URLs as fallbacks.
 */

export function getSizedImageUrl(url, width) {
  if (!url || typeof url !== 'string') return '';
  const clean = url.trim();
  if (!clean) return '';

  // Googleusercontent AIDA/CDN URLs support =w{width}-rw (WebP) or =w{width} sizing
  if (clean.includes('lh3.googleusercontent.com/')) {
    const base = clean.replace(/=[ws]\d+(-[a-z]+)*$/i, '');
    return `${base}=w${width}-rw`;
  }

  return clean;
}

export function buildResponsiveImageAttrs(url, { widths = [320, 480, 720], sizes = '(max-width: 640px) 46vw, (max-width: 1024px) 31vw, 320px', defaultWidth = 480 } = {}) {
  if (!url || typeof url !== 'string') {
    return { src: '', srcset: '', sizes: '', fallbackSrc: '' };
  }

  const fallbackSrc = url.trim();
  if (fallbackSrc.includes('lh3.googleusercontent.com/')) {
    const src = getSizedImageUrl(fallbackSrc, defaultWidth);
    const srcset = widths.map((w) => `${getSizedImageUrl(fallbackSrc, w)} ${w}w`).join(', ');
    return { src, srcset, sizes, fallbackSrc };
  }

  return { src: fallbackSrc, srcset: '', sizes: '', fallbackSrc };
}
