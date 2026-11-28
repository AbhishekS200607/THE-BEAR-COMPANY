import { getCart, addToCart, removeFromCart, updateCartQty, getCartTotal, getCartCount, setState } from '../state/store.js';

export function cartGetCart() {
  return getCart();
}

/**
 * Flexible addItem supporting both:
 * 1. addItem({ id, name, price, size, colour, image, mode, quantity, variantId })
 * 2. addItem(product, colour, size, quantity)
 */
export function addItem(productOrItem, colour, size, quantity = 1) {
  if (productOrItem && typeof productOrItem === 'object' && productOrItem.size && !productOrItem.sizes) {
    // Single item payload object
    addToCart({
      id: productOrItem.id,
      variantId: productOrItem.variantId || null,
      slug: productOrItem.slug || productOrItem.id,
      name: productOrItem.name,
      price: productOrItem.price,
      colour: productOrItem.colour || 'Standard',
      size: productOrItem.size,
      quantity: productOrItem.quantity || 1,
      image: productOrItem.image || (productOrItem.images && productOrItem.images[0]) || '',
      mode: productOrItem.mode || 'bear',
      isPreorder: Boolean(productOrItem.isPreorder || productOrItem.isComingSoon),
    });
  } else {
    // Product object + positional arguments
    if (productOrItem?.isStockout) {
      return false;
    }
    const chosenSize = size || (productOrItem?.sizes && (productOrItem.sizes.find((s) => s.available)?.size || productOrItem.sizes[0]?.size)) || 'M';
    const chosenColour = colour || (productOrItem?.colours && productOrItem.colours[0]?.name) || 'Standard';
    const matchedSizeEntry = Array.isArray(productOrItem?.sizes)
      ? productOrItem.sizes.find((s) => String(s.size || '').trim().toLowerCase() === String(chosenSize).trim().toLowerCase())
      : null;
    if (matchedSizeEntry && matchedSizeEntry.available === false && !productOrItem?.isPreorder) {
      return false;
    }

    // Resolve real Supabase variantId (strictly matching both colour and size against variants)
    let resolvedVariantId = productOrItem?.variantId || null;
    const variantsList = Array.isArray(productOrItem?.variants) && productOrItem.variants.length > 0
      ? productOrItem.variants
      : (Array.isArray(productOrItem?.sizes) ? productOrItem.sizes : []);

    if (!resolvedVariantId && variantsList.length > 0) {
      const targetSize = String(chosenSize || '').trim().toLowerCase();
      const targetColour = String(chosenColour || '').trim().toLowerCase();
      const hasDistinctColours = variantsList.some((v) => v.colour || v.colour_name || v.color);

      const match = variantsList.find((v) => {
        const sizeMatch = String(v.size || '').trim().toLowerCase() === targetSize;
        if (!sizeMatch) return false;
        const vColour = String(v.colour || v.colour_name || v.color || '').trim().toLowerCase();
        if (!hasDistinctColours || !vColour || targetColour === 'standard') return true;
        return vColour === targetColour;
      });
      if (match?.variantId) {
        resolvedVariantId = match.variantId;
      }
    }

    const colourImage =
      productOrItem.primaryImageByColour?.[chosenColour] ||
      productOrItem.imagesByColour?.[chosenColour]?.[0] ||
      (productOrItem.images && productOrItem.images[0]) ||
      productOrItem.image ||
      '';

    addToCart({
      id: productOrItem.id,
      variantId: resolvedVariantId,
      slug: productOrItem.slug || productOrItem.id,
      name: productOrItem.name,
      price: productOrItem.price,
      colour: chosenColour,
      size: chosenSize,
      quantity: quantity || 1,
      image: colourImage,
      mode: productOrItem.mode || 'bear',
      isPreorder: Boolean(productOrItem.isPreorder || productOrItem.isComingSoon),
    });
  }
}

export function removeItem(productId, size, colour) {
  removeFromCart(productId, size, colour);
}

export function updateQuantity(productId, size, colour, newQty) {
  updateCartQty(productId, size, colour, newQty);
}

export function clearCart() {
  setState({ cart: [] });
}

export function getTotal() {
  return getCartTotal();
}

export function getItemCount() {
  return getCartCount();
}

export default { cartGetCart, addItem, removeItem, updateQuantity, clearCart, getTotal, getItemCount };
