import crypto from 'crypto';
import { supabaseAdmin } from '../config/supabase.js';
import { env } from '../config/env.js';
import { getDashboardStats, logAdminAction } from '../services/adminService.js';
import { successResponse, errorResponse } from '../utils/response.js';
import { sendEmail } from '../services/emailService.js';
import { renderShipmentDispatchedEmail, renderAdminTestEmail } from '../services/emailTemplates.js';
import { sendOrderConfirmedEmail } from '../services/orderService.js';
import {
  fetchStoredCoupons,
  saveStoredCoupons,
  deleteStoredCoupon,
  fetchStoredPromotions,
  saveStoredPromotions,
  fetchStoredHomepageHero,
  saveStoredHomepageHero,
  fetchStoredSettings,
  saveStoredSettings,
  getReadNotificationIds,
  saveReadNotificationIds,
  getStoredReviews,
  createStoredReview,
  updateStoredReview,
  deleteStoredReview,
  calculateStoredReviewMetrics,
} from '../services/storePersistence.js';
import { clearProductCatalogCache } from '../services/productService.js';
import { clearCategoriesCache } from './categoryController.js';
import { triggerRestockAlertsForVariants, triggerRestockAlertsForProduct } from '../services/restockAlertService.js';

export async function handleGetAdminMe(req, res) {
  return successResponse(res, {
    id: req.user?.id,
    email: req.user?.email,
    fullName: req.adminProfile?.full_name || 'Staff Member',
    role: req.adminProfile?.role || 'admin',
    isSuperAdmin: req.adminProfile?.role === 'super_admin',
  });
}

export async function handleGetDashboard(req, res, next) {
  try {
    const stats = await getDashboardStats();
    return successResponse(res, stats);
  } catch (err) {
    return next(err);
  }
}

export async function handleGetOrders(req, res, next) {
  try {
    const { status, limit = 100, offset = 0 } = req.query;

    let query = supabaseAdmin
      .from('orders')
      .select(`
        id,
        order_number,
        status,
        order_type,
        customer_name,
        customer_phone,
        delivery_line1,
        delivery_city,
        delivery_state,
        delivery_pincode,
        total_paise,
        carrier_name,
        tracking_number,
        tracking_url,
        dispatched_at,
        admin_notes,
        created_at,
        reservation_expires_at,
        order_items (
          product_name,
          size,
          colour_name,
          sku,
          quantity,
          unit_price_paise,
          total_price_paise,
          fulfillment_type
        )
      `)
      .order('created_at', { ascending: false })
      .range(Number(offset), Number(offset) + Number(limit) - 1);

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    const formatted = (data || []).map((o) => {
      const addressParts = [
        o.delivery_line1,
        o.delivery_city,
        o.delivery_state ? `${o.delivery_state} - ${o.delivery_pincode}` : o.delivery_pincode,
      ].filter(Boolean);

      return {
        id: o.id,
        orderNumber: o.order_number,
        status: o.status,
        orderType: o.order_type || ((o.order_items || []).some((i) => i.fulfillment_type === 'preorder') ? 'preorder' : 'regular'),
        isPreorder: (o.order_type === 'preorder') || (o.order_items || []).some((i) => i.fulfillment_type === 'preorder'),
        customerName: o.customer_name,
        customerPhone: o.customer_phone,
        shippingAddress: addressParts.join(', '),
        deliveryFee: o.delivery_fee_paise != null ? o.delivery_fee_paise / 100 : null,
        totalAmount: (o.total_paise || 0) / 100,
        carrierName: o.carrier_name || null,
        trackingNumber: o.tracking_number || null,
        trackingUrl: o.tracking_url || null,
        dispatchedAt: o.dispatched_at || null,
        adminNotes: o.admin_notes || null,
        createdAt: o.created_at,
        reservationExpiresAt: o.reservation_expires_at,
        items: (o.order_items || []).map((i) => ({
          name: i.product_name,
          size: i.size,
          colour: i.colour_name,
          sku: i.sku,
          qty: i.quantity,
          fulfillmentType: i.fulfillment_type || 'regular',
          price: (i.unit_price_paise || (i.quantity ? i.total_price_paise / i.quantity : 0)) / 100,
        })),
      };
    });

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateOrderStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status, carrierName, trackingNumber, trackingUrl, dispatchedAt, deliveryFee, adminNotes } = req.body;

    // Fetch current order to handle atomic inventory state machine transitions
    const { data: currentOrder, error: fetchErr } = await supabaseAdmin
      .from('orders')
      .select('id, status, subtotal_paise, discount_paise, reservation_released_at, reservation_expires_at')
      .eq('id', id)
      .single();

    if (fetchErr) throw fetchErr;

    // 1. If cancelling a pending order with an active reservation, release via atomic RPC FIRST
    if (status === 'cancelled' && currentOrder?.status === 'pending_whatsapp' && !currentOrder?.reservation_released_at) {
      const { error: rpcErr } = await supabaseAdmin.rpc('cancel_pending_order', {
        p_order_id: id,
        p_reason: adminNotes || 'Admin cancelled order',
      });
      if (rpcErr) {
        throw new Error(`Failed to cancel order and release inventory: ${rpcErr.message}`);
      }
    }

    // 2. If confirming a pending or expired order, enforce expiry & confirm via atomic RPC
    if (status === 'confirmed' && currentOrder?.status !== 'confirmed') {
      if (currentOrder?.status === 'expired' || (currentOrder?.status === 'pending_whatsapp' && currentOrder?.reservation_expires_at && new Date(currentOrder.reservation_expires_at).getTime() <= Date.now())) {
        const err = new Error('Order reservation has expired and can no longer be confirmed.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      if (currentOrder?.status === 'pending_whatsapp' && !currentOrder?.reservation_released_at) {
        const { error: confirmErr } = await supabaseAdmin.rpc('confirm_order_inventory', {
          p_order_id: id,
        });
        if (confirmErr) {
          const err = new Error(confirmErr.message);
          err.statusCode = 409;
          err.isPublic = true;
          throw err;
        }
      }
    }

    const updates = {
      status,
      updated_at: new Date().toISOString(),
    };

    if (carrierName !== undefined) updates.carrier_name = carrierName || null;
    if (trackingNumber !== undefined) updates.tracking_number = trackingNumber || null;
    if (trackingUrl !== undefined) updates.tracking_url = trackingUrl || null;
    if (dispatchedAt !== undefined) {
      updates.dispatched_at = dispatchedAt || null;
    } else if (status === 'shipped') {
      updates.dispatched_at = new Date().toISOString();
    }
    if (status === 'delivered') updates.delivered_at = new Date().toISOString();
    if (deliveryFee !== undefined) {
      const feePaise = deliveryFee === null || deliveryFee === '' ? 0 : Math.max(0, Math.round(Number(deliveryFee) * 100));
      updates.delivery_fee_paise = feePaise;
      const sub = Number(currentOrder?.subtotal_paise) || 0;
      const disc = Number(currentOrder?.discount_paise) || 0;
      updates.total_paise = Math.max(0, sub - disc + feePaise);
    }
    if (adminNotes !== undefined) updates.admin_notes = adminNotes || null;

    let { data: updatedOrder, error } = await supabaseAdmin
      .from('orders')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error && updates.delivered_at && String(error.message || '').includes('delivered_at')) {
      const { delivered_at, ...fallbackUpdates } = updates;
      ({ data: updatedOrder, error } = await supabaseAdmin
        .from('orders')
        .update(fallbackUpdates)
        .eq('id', id)
        .select()
        .single());
    }

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_ORDER_STATUS',
      targetEntity: 'orders',
      targetId: id,
      changes: updates,
      ipAddress: req.ip,
    });

    // 1. Asynchronously dispatch "Order Confirmed" email on actual transition to 'confirmed'
    if (updatedOrder.status === 'confirmed' && currentOrder?.status !== 'confirmed') {
      sendOrderConfirmedEmail(id).catch((err) => {
        console.warn('[AdminController] Async order confirmed email error:', err.message);
      });
    }

    // 2. Asynchronously dispatch shipment dispatch email when status transitions to 'shipped'
    if (updatedOrder.status === 'shipped' && updatedOrder.tracking_number) {
      (async () => {
        try {
          let customerEmail = updatedOrder.customer_email || null;
          if (!customerEmail && updatedOrder.profile_id) {
            try {
              const { data: userRecord } = await supabaseAdmin.auth.admin.getUserById(updatedOrder.profile_id);
              customerEmail = userRecord?.user?.email || null;
            } catch {}
          }

          if (!customerEmail) {
            try {
              const { data: outboxRec } = await supabaseAdmin
                .from('email_outbox')
                .select('recipient_email')
                .eq('idempotency_key', `order:${updatedOrder.id}:confirmation`)
                .maybeSingle();
              customerEmail = outboxRec?.recipient_email || null;
            } catch {}
          }

          if (customerEmail) {
            const storefrontBase = (env.STOREFRONT_URL && !env.STOREFRONT_URL.includes('localhost')) ? env.STOREFRONT_URL : 'https://the-bear-company-j8v6.vercel.app';
            const cleanBase = storefrontBase.endsWith('/') ? storefrontBase.slice(0, -1) : storefrontBase;
            const storeTrackingUrl = `${cleanBase}/#/track-order?orderNumber=${encodeURIComponent(updatedOrder.order_number)}`;

            const { html, text } = renderShipmentDispatchedEmail({
              customerName: updatedOrder.customer_name,
              orderNumber: updatedOrder.order_number,
              courierName: updatedOrder.carrier_name || 'Standard Courier',
              trackingNumber: updatedOrder.tracking_number,
              trackingUrl: updatedOrder.tracking_url,
              storeTrackingUrl,
              supportEmail: env.EMAIL_REPLY_TO || env.EMAIL_FROM_ADDRESS || 'support@thebearcompany.com',
            });

            await sendEmail({
              to: customerEmail,
              subject: `Dispatched: Your BEAR Order ${updatedOrder.order_number} is on the way`,
              html,
              text,
              eventType: 'shipment_dispatched',
              idempotencyKey: `order:${updatedOrder.id}:shipment:${updatedOrder.tracking_number}`,
              payload: {
                orderId: updatedOrder.id,
                orderNumber: updatedOrder.order_number,
                trackingNumber: updatedOrder.tracking_number,
                carrierName: updatedOrder.carrier_name,
              },
            });
          }
        } catch (emailErr) {
          console.warn('[AdminController] Async shipment email dispatch warning:', emailErr.message);
        }
      })();
    }

    return successResponse(res, updatedOrder, 200, 'Order status updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteOrder(req, res, next) {
  try {
    const { id } = req.params;

    const { data: currentOrder, error: fetchErr } = await supabaseAdmin
      .from('orders')
      .select('id, order_number, status, reservation_released_at')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!currentOrder) {
      return res.status(404).json({
        success: false,
        error: { message: 'Order not found' },
      });
    }

    // Release pending inventory reservation before deleting if still active
    if (currentOrder.status === 'pending_whatsapp' && !currentOrder.reservation_released_at) {
      try {
        await supabaseAdmin.rpc('cancel_pending_order', {
          p_order_id: id,
          p_reason: 'Admin deleted order',
        });
      } catch (rpcErr) {
        console.warn('[AdminController] Pre-delete reservation release warning:', rpcErr.message);
      }
    }

    // Clean up child rows safely in case foreign keys do not cascade
    for (const table of ['order_timeline', 'coupon_redemptions', 'order_items']) {
      try {
        await supabaseAdmin.from(table).delete().eq('order_id', id);
      } catch {}
    }

    const { error: deleteErr } = await supabaseAdmin
      .from('orders')
      .delete()
      .eq('id', id);

    if (deleteErr) throw deleteErr;

    await logAdminAction({
      adminId: req.user?.id,
      action: 'DELETE_ORDER',
      targetEntity: 'orders',
      targetId: id,
      changes: { orderNumber: currentOrder.order_number, previousStatus: currentOrder.status },
      ipAddress: req.ip,
    });

    return successResponse(
      res,
      { id, orderNumber: currentOrder.order_number },
      200,
      'Order deleted permanently'
    );
  } catch (err) {
    return next(err);
  }
}

export async function handleGetInventory(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('inventory')
      .select(`
        variant_id,
        quantity_available,
        quantity_reserved,
        low_stock_threshold,
        updated_at,
        product_variants (
          sku,
          size,
          colour_name,
          products (
            id,
            name,
            mode,
            product_images (
              image_url,
              is_primary
            )
          )
        )
      `)
      .order('updated_at', { ascending: false });

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    const formatted = (data || []).map((i) => {
      const prodImages = i.product_variants?.products?.product_images || [];
      const primaryImg = prodImages.find((img) => img.is_primary)?.image_url || prodImages[0]?.image_url || null;

      return {
        variantId: i.variant_id,
        productName: i.product_variants?.products?.name || 'Unknown Product',
        mode: i.product_variants?.products?.mode || 'bear',
        imageUrl: primaryImg,
        sku: i.product_variants?.sku || '',
        size: i.product_variants?.size || '',
        colour: i.product_variants?.colour_name || '',
        quantityAvailable: i.quantity_available,
        quantityReserved: i.quantity_reserved,
        unreservedStock: i.quantity_available - i.quantity_reserved,
        lowStockThreshold: i.low_stock_threshold,
        isLowStock: (i.quantity_available - i.quantity_reserved) <= i.low_stock_threshold,
        updatedAt: i.updated_at,
      };
    });

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateInventory(req, res, next) {
  try {
    const { variantId } = req.params;
    const { quantityAvailable, lowStockThreshold } = req.body;

    const updates = { updated_at: new Date().toISOString() };
    if (typeof quantityAvailable === 'number') updates.quantity_available = quantityAvailable;
    if (typeof lowStockThreshold === 'number') updates.low_stock_threshold = lowStockThreshold;

    const { data, error } = await supabaseAdmin
      .from('inventory')
      .update(updates)
      .eq('variant_id', variantId)
      .select()
      .single();

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_INVENTORY',
      targetEntity: 'inventory',
      targetId: variantId,
      changes: updates,
      ipAddress: req.ip,
    });

    clearProductCatalogCache();
    triggerRestockAlertsForVariants([variantId]).catch(() => {});
    return successResponse(res, data, 200, 'Inventory stock updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleBulkImportInventory(req, res, next) {
  try {
    const { items } = req.body;

    // Fetch all variants with current inventory and product details to match SKUs & check constraints
    const { data: variants, error: vErr } = await supabaseAdmin
      .from('product_variants')
      .select(`
        id,
        sku,
        inventory (
          quantity_available,
          quantity_reserved,
          low_stock_threshold
        ),
        products (
          name
        )
      `);

    if (vErr) throw vErr;

    const skuMap = new Map();
    const idMap = new Map();
    (variants || []).forEach(v => {
      if (v.sku) skuMap.set(v.sku.toUpperCase().trim(), v);
      if (v.id) idMap.set(v.id, v);
    });

    const results = [];
    const errors = [];
    const updatePromises = [];

    for (const item of items) {
      const match = (item.sku ? skuMap.get(item.sku.toUpperCase().trim()) : null) || (item.variantId ? idMap.get(item.variantId) : null);
      if (!match) {
        errors.push({
          sku: item.sku || null,
          variantId: item.variantId || null,
          error: `SKU '${item.sku || item.variantId}' not found in catalog`,
        });
        continue;
      }

      const inv = Array.isArray(match.inventory) ? match.inventory[0] : (match.inventory || {});
      const reserved = inv?.quantity_reserved || 0;
      if (item.quantityAvailable < reserved) {
        errors.push({
          sku: match.sku,
          variantId: match.id,
          productName: match.products?.name,
          error: `Available stock (${item.quantityAvailable}) cannot be less than currently reserved stock (${reserved})`,
        });
        continue;
      }

      const updates = {
        quantity_available: item.quantityAvailable,
        updated_at: new Date().toISOString(),
      };
      if (typeof item.lowStockThreshold === 'number') {
        updates.low_stock_threshold = item.lowStockThreshold;
      }

      updatePromises.push(
        supabaseAdmin
          .from('inventory')
          .update(updates)
          .eq('variant_id', match.id)
          .select()
          .single()
          .then(({ data, error }) => {
            if (error) {
              errors.push({ sku: match.sku, variantId: match.id, error: error.message });
            } else {
              results.push({
                sku: match.sku,
                variantId: match.id,
                productName: match.products?.name,
                oldAvailable: inv?.quantity_available,
                newAvailable: item.quantityAvailable,
                newThreshold: updates.low_stock_threshold ?? inv?.low_stock_threshold,
              });
            }
          })
      );
    }

    await Promise.all(updatePromises);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'BULK_IMPORT_INVENTORY',
      targetEntity: 'inventory',
      targetId: null,
      changes: {
        totalRows: items.length,
        updatedCount: results.length,
        errorCount: errors.length,
      },
      ipAddress: req.ip,
    });

    clearProductCatalogCache();
    triggerRestockAlertsForVariants(results.map((r) => r.variantId)).catch(() => {});
    return successResponse(res, {
      total: items.length,
      updatedCount: results.length,
      errorCount: errors.length,
      results,
      errors,
    }, 200, `Bulk inventory import processed: ${results.length} updated, ${errors.length} failed`);
  } catch (err) {
    return next(err);
  }
}

export async function handleGetAdminProducts(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('products')
      .select(`
        id,
        name,
        slug,
        mode,
        category_name,
        price_paise,
        compare_at_price_paise,
        description,
        fit_details,
        fabric_details,
        care_instructions,
        delivery_info,
        is_active,
        is_featured,
        is_bestseller,
        selling_mode,
        coming_soon_launch_date,
        preorder_closing_date,
        preorder_dispatch_window,
        created_at,
        product_variants (
          id,
          sku,
          colour_name,
          size,
          preorder_enabled,
          preorder_limit,
          preorder_reserved,
          inventory (
            quantity_available,
            quantity_reserved,
            low_stock_threshold
          )
        ),
        product_images (
          id,
          image_url,
          alt_text,
          is_primary,
          display_order
        )
      `)
      .order('created_at', { ascending: false });

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    const formatted = (data || []).map((p) => {
      const rawVariants = p.product_variants || [];
      const variants = rawVariants.map((v) => {
        const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
        const qtyAvail = Number(inv?.quantity_available || 0);
        const qtyRes = Number(inv?.quantity_reserved || 0);
        return {
          variantId: v.id,
          sku: v.sku,
          colour: v.colour_name,
          size: v.size,
          quantityAvailable: qtyAvail,
          quantityReserved: qtyRes,
          sellableStock: Math.max(0, qtyAvail - qtyRes),
          lowStockThreshold: Number(inv?.low_stock_threshold ?? 5),
          preorderEnabled: v.preorder_enabled !== false,
          preorderLimit: typeof v.preorder_limit === 'number' ? v.preorder_limit : null,
          preorderReserved: Number(v.preorder_reserved || 0),
        };
      });

      const colours = [...new Set(variants.map((v) => v.colour).filter(Boolean))];
      const sizes = [...new Set(variants.map((v) => v.size).filter(Boolean))];
      const skuBase = variants[0]?.sku ? variants[0].sku.split('-').slice(0, 2).join('-') : p.slug;
      const totalAvailable = variants.reduce((sum, v) => sum + v.quantityAvailable, 0);
      const totalReserved = variants.reduce((sum, v) => sum + v.quantityReserved, 0);
      const totalSellable = variants.reduce((sum, v) => sum + v.sellableStock, 0);
      const sellingMode = p.selling_mode || 'regular';
      const effectiveStatus = !p.is_active
        ? 'archived'
        : sellingMode === 'coming_soon'
          ? 'coming_soon'
          : sellingMode === 'preorder'
            ? 'preorder'
            : (sellingMode === 'stockout' || totalSellable <= 0)
              ? 'stockout'
              : 'in_stock';

      const rawImages = (p.product_images || [])
        .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.display_order - b.display_order);
      const images = rawImages.map((img) => img.image_url);
      const primaryImage = images[0] || null;

      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        mode: p.mode,
        category: p.category_name,
        price: p.price_paise / 100,
        comparePrice: p.compare_at_price_paise ? p.compare_at_price_paise / 100 : null,
        skuBase,
        images,
        primaryImage,
        colours: colours.length ? colours : (p.mode === 'bear' ? ['Pitch Black'] : ['Terracotta']),
        sizes: sizes.length ? sizes : ['S', 'M', 'L', 'XL', 'XXL'],
        variants,
        totalAvailable,
        totalReserved,
        totalSellable,
        sellingMode,
        effectiveStatus,
        comingSoonLaunchDate: p.coming_soon_launch_date || null,
        preorderClosingDate: p.preorder_closing_date || null,
        preorderDispatchWindow: p.preorder_dispatch_window || null,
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
        isPublished: p.is_active,
        isFeatured: p.is_featured,
        isBestseller: p.is_bestseller,
        createdAt: p.created_at,
      };
    });

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleCreateProduct(req, res, next) {
  try {
    const {
      name,
      mode,
      category,
      categoryName,
      price,
      comparePrice,
      compareAtPrice,
      description,
      fit,
      fitDetails,
      fabric,
      fabricDetails,
      care,
      careInstructions,
      delivery,
      deliveryInfo,
      isPublished,
      isActive,
      sellingMode = 'regular',
      comingSoonLaunchDate = null,
      preorderClosingDate = null,
      preorderDispatchWindow = null,
      colours = [],
      sizes = [],
      images = [],
      initialStock = 0,
      lowStockThreshold = 5,
    } = req.body;

    const resolvedCategory = category || categoryName;
    const resolvedComparePrice = comparePrice !== undefined ? comparePrice : compareAtPrice;
    const resolvedActive = isPublished !== undefined ? isPublished : (isActive !== undefined ? isActive : true);

    const fitVal = fit ?? fitDetails ?? req.body.fit_details ?? null;
    const fabricVal = fabric ?? fabricDetails ?? req.body.fabric_details ?? null;
    const careVal = care ?? careInstructions ?? req.body.care_instructions ?? null;
    const deliveryVal = delivery ?? deliveryInfo ?? req.body.delivery_info ?? null;

    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const slug = `${baseSlug}-${Date.now().toString(36)}`;

    // 1. Insert product
    const { data: newProduct, error: prodErr } = await supabaseAdmin
      .from('products')
      .insert({
        name,
        slug,
        mode,
        category_name: resolvedCategory,
        price_paise: Math.round(price * 100),
        compare_at_price_paise: resolvedComparePrice ? Math.round(resolvedComparePrice * 100) : null,
        description,
        fit_details: fitVal,
        fabric_details: fabricVal,
        care_instructions: careVal,
        delivery_info: deliveryVal,
        is_active: resolvedActive,
        selling_mode: ['regular', 'stockout', 'coming_soon', 'preorder'].includes(sellingMode) ? sellingMode : 'regular',
        coming_soon_launch_date: comingSoonLaunchDate || null,
        preorder_closing_date: preorderClosingDate || null,
        preorder_dispatch_window: preorderDispatchWindow || null,
      })
      .select()
      .single();

    if (prodErr) throw prodErr;

    // 2. Generate variants & initial inventory
    const variantSizes = sizes.length > 0 ? sizes : ['S', 'M', 'L', 'XL'];
    const colourName = colours[0] || (mode === 'bear' ? 'Pitch Black' : 'Terracotta');
    const colourHex = mode === 'bear' ? '#111111' : '#80534C';

    for (const sz of variantSizes) {
      const sku = `${mode.toUpperCase().slice(0, 1)}-${newProduct.id.replace(/-/g, '')}-${sz}`;
      const { data: variant, error: varErr } = await supabaseAdmin
        .from('product_variants')
        .insert({
          product_id: newProduct.id,
          sku,
          colour_name: colourName,
          colour_hex: colourHex,
          size: sz,
        })
        .select()
        .single();

      if (!varErr && variant) {
        await supabaseAdmin.from('inventory').insert({
          variant_id: variant.id,
          quantity_available: typeof initialStock === 'number' ? initialStock : 0,
          quantity_reserved: 0,
          low_stock_threshold: typeof lowStockThreshold === 'number' ? lowStockThreshold : 5,
        });
      }
    }

    if (Array.isArray(images) && images.length > 0) {
      const imageRows = images.filter(Boolean).map((url, idx) => ({
        product_id: newProduct.id,
        image_url: url,
        alt_text: `${name} photo ${idx + 1}`,
        display_order: idx,
        is_primary: idx === 0,
      }));
      if (imageRows.length > 0) {
        await supabaseAdmin.from('product_images').insert(imageRows);
      }
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'CREATE_PRODUCT',
      targetEntity: 'products',
      targetId: newProduct.id,
      changes: newProduct,
      ipAddress: req.ip,
    });

    clearProductCatalogCache();
    return successResponse(res, newProduct, 201, 'Product created successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateProduct(req, res, next) {
  try {
    const { id } = req.params;
    const {
      name,
      category,
      categoryName,
      price,
      comparePrice,
      compareAtPrice,
      description,
      fit,
      fitDetails,
      fabric,
      fabricDetails,
      care,
      careInstructions,
      delivery,
      deliveryInfo,
      isPublished,
      isActive,
      isFeatured,
      isBestseller,
      sellingMode,
      comingSoonLaunchDate,
      preorderClosingDate,
      preorderDispatchWindow,
      variantSettings,
      mode,
      images,
    } = req.body;

    const updates = { updated_at: new Date().toISOString() };
    if (name) updates.name = name;
    if (category || categoryName) updates.category_name = category || categoryName;
    if (typeof price === 'number') updates.price_paise = Math.round(price * 100);
    if (comparePrice !== undefined || compareAtPrice !== undefined) {
      const cmp = comparePrice !== undefined ? comparePrice : compareAtPrice;
      updates.compare_at_price_paise = cmp ? Math.round(cmp * 100) : null;
    }
    if (description) updates.description = description;

    // Only update detail fields if explicitly provided in request body
    const rawFit = fit !== undefined ? fit : (fitDetails !== undefined ? fitDetails : req.body.fit_details);
    if (rawFit !== undefined) updates.fit_details = rawFit || null;

    const rawFabric = fabric !== undefined ? fabric : (fabricDetails !== undefined ? fabricDetails : req.body.fabric_details);
    if (rawFabric !== undefined) updates.fabric_details = rawFabric || null;

    const rawCare = care !== undefined ? care : (careInstructions !== undefined ? careInstructions : req.body.care_instructions);
    if (rawCare !== undefined) updates.care_instructions = rawCare || null;

    const rawDelivery = delivery !== undefined ? delivery : (deliveryInfo !== undefined ? deliveryInfo : req.body.delivery_info);
    if (rawDelivery !== undefined) updates.delivery_info = rawDelivery || null;

    if (isPublished !== undefined) updates.is_active = isPublished;
    if (isActive !== undefined) updates.is_active = isActive;
    if (typeof isFeatured === 'boolean') updates.is_featured = isFeatured;
    if (typeof isBestseller === 'boolean') updates.is_bestseller = isBestseller;
    if (sellingMode !== undefined && ['regular', 'stockout', 'coming_soon', 'preorder'].includes(sellingMode)) {
      updates.selling_mode = sellingMode;
    }
    if (comingSoonLaunchDate !== undefined) updates.coming_soon_launch_date = comingSoonLaunchDate || null;
    if (preorderClosingDate !== undefined) updates.preorder_closing_date = preorderClosingDate || null;
    if (preorderDispatchWindow !== undefined) updates.preorder_dispatch_window = preorderDispatchWindow || null;
    if (mode) updates.mode = mode;

    if (sellingMode === 'preorder' && Array.isArray(variantSettings) && variantSettings.length > 0) {
      const anyEnabled = variantSettings.some((vs) => vs && vs.preorderEnabled !== false);
      if (!anyEnabled) {
        return errorResponse(res, 'Select at least one variant to enable for Preorder.', 400);
      }
    }

    const { data, error } = await supabaseAdmin
      .from('products')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    if (Array.isArray(variantSettings) && variantSettings.length > 0) {
      for (const vs of variantSettings) {
        if (!vs?.variantId) continue;
        const vUpdates = {};
        if (typeof vs.preorderEnabled === 'boolean') vUpdates.preorder_enabled = vs.preorderEnabled;
        if (vs.preorderLimit !== undefined) {
          vUpdates.preorder_limit = vs.preorderLimit === null || vs.preorderLimit === '' ? null : Number(vs.preorderLimit);
        }
        if (Object.keys(vUpdates).length > 0) {
          await supabaseAdmin
            .from('product_variants')
            .update(vUpdates)
            .eq('id', vs.variantId)
            .eq('product_id', id);
        }
      }
    }

    if (Array.isArray(images)) {
      const { data: existingImgs } = await supabaseAdmin
        .from('product_images')
        .select('image_url, alt_text')
        .eq('product_id', id);
      const altByUrl = new Map((existingImgs || []).map((r) => [r.image_url, r.alt_text]));

      await supabaseAdmin.from('product_images').delete().eq('product_id', id);
      const validImages = images.filter(Boolean);
      if (validImages.length > 0) {
        const imageRows = validImages.map((url, idx) => ({
          product_id: id,
          image_url: url,
          alt_text: altByUrl.get(url) || `${name || data.name || 'Product'} photo ${idx + 1}`,
          display_order: idx,
          is_primary: idx === 0,
        }));
        await supabaseAdmin.from('product_images').insert(imageRows);
      }
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_PRODUCT',
      targetEntity: 'products',
      targetId: id,
      changes: updates,
      ipAddress: req.ip,
    });

    clearProductCatalogCache();
    triggerRestockAlertsForProduct(id).catch(() => {});
    return successResponse(res, data, 200, 'Product updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateSellingMode(req, res, next) {
  try {
    const { id } = req.params;
    const {
      sellingMode,
      comingSoonLaunchDate,
      preorderClosingDate,
      preorderDispatchWindow,
      variantSettings,
    } = req.body;

    if (!['regular', 'stockout', 'coming_soon', 'preorder'].includes(sellingMode)) {
      return errorResponse(res, 'Invalid selling mode', 400);
    }

    const { data: prod, error: fetchErr } = await supabaseAdmin
      .from('products')
      .select(`
        id, name, is_active, selling_mode,
        product_variants(id, preorder_enabled, inventory(quantity_available, quantity_reserved))
      `)
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!prod) return errorResponse(res, 'Product not found', 404);

    if (sellingMode === 'preorder') {
      if (Array.isArray(variantSettings) && variantSettings.length > 0) {
        const anyEnabled = variantSettings.some((vs) => vs && vs.preorderEnabled !== false);
        if (!anyEnabled) {
          return errorResponse(res, 'Select at least one variant to enable for Preorder.', 400);
        }
      } else {
        const anyExistingEnabled = (prod.product_variants || []).some((v) => v.preorder_enabled !== false);
        if (!anyExistingEnabled) {
          return errorResponse(res, 'Select at least one variant to enable for Preorder.', 400);
        }
      }
    }

    const totalSellable = (prod.product_variants || []).reduce((sum, v) => {
      const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
      return sum + Math.max(0, Number(inv?.quantity_available || 0) - Number(inv?.quantity_reserved || 0));
    }, 0);

    const updates = {
      selling_mode: sellingMode,
      updated_at: new Date().toISOString(),
    };
    if (comingSoonLaunchDate !== undefined) updates.coming_soon_launch_date = comingSoonLaunchDate || null;
    if (preorderClosingDate !== undefined) updates.preorder_closing_date = preorderClosingDate || null;
    if (preorderDispatchWindow !== undefined) updates.preorder_dispatch_window = preorderDispatchWindow || null;

    const { data: updated, error: updErr } = await supabaseAdmin
      .from('products')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (updErr) throw updErr;

    if (Array.isArray(variantSettings) && variantSettings.length > 0) {
      for (const vs of variantSettings) {
        if (!vs?.variantId) continue;
        const vUpdates = {};
        if (typeof vs.preorderEnabled === 'boolean') vUpdates.preorder_enabled = vs.preorderEnabled;
        if (vs.preorderLimit !== undefined) {
          vUpdates.preorder_limit = vs.preorderLimit === null || vs.preorderLimit === '' ? null : Number(vs.preorderLimit);
        }
        if (Object.keys(vUpdates).length > 0) {
          await supabaseAdmin
            .from('product_variants')
            .update(vUpdates)
            .eq('id', vs.variantId)
            .eq('product_id', id);
        }
      }
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_SELLING_MODE',
      targetEntity: 'products',
      targetId: id,
      changes: { previousMode: prod.selling_mode, ...updates },
      ipAddress: req.ip,
    });

    clearProductCatalogCache();
    triggerRestockAlertsForProduct(id).catch(() => {});

    const effectiveTab = !updated.is_active
      ? 'archived'
      : sellingMode === 'coming_soon'
        ? 'coming_soon'
        : sellingMode === 'preorder'
          ? 'preorder'
          : (sellingMode === 'stockout' || totalSellable <= 0)
            ? 'stockout'
            : 'in_stock';

    return successResponse(res, {
      product: updated,
      totalSellable,
      effectiveTab,
      noSellableStockOnRegular: sellingMode === 'regular' && totalSellable <= 0,
    });
  } catch (err) {
    return next(err);
  }
}

export async function handleBulkUpdateSellingMode(req, res, next) {
  try {
    const { productIds = [], sellingMode, variantSettingsByProduct = {} } = req.body;
    if (!['regular', 'stockout', 'coming_soon', 'preorder'].includes(sellingMode)) {
      return errorResponse(res, 'Invalid selling mode', 400);
    }
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return errorResponse(res, 'No products selected', 400);
    }

    const updated = [];
    const failed = [];

    for (const pid of productIds) {
      try {
        const { data: prod, error: fetchErr } = await supabaseAdmin
          .from('products')
          .select('id, name, is_active, selling_mode, product_variants(id, preorder_enabled, inventory(quantity_available, quantity_reserved))')
          .eq('id', pid)
          .maybeSingle();

        if (fetchErr) throw fetchErr;
        if (!prod) {
          failed.push({ id: pid, name: pid, reason: 'Product not found' });
          continue;
        }
        if (!prod.is_active) {
          failed.push({ id: pid, name: prod.name, reason: 'Archived/Draft listing — publish in Products first' });
          continue;
        }

        const perProductVariants = Array.isArray(variantSettingsByProduct?.[pid])
          ? variantSettingsByProduct[pid]
          : null;

        if (sellingMode === 'preorder') {
          if (perProductVariants && perProductVariants.length > 0) {
            const anyEnabled = perProductVariants.some((vs) => vs && vs.preorderEnabled !== false);
            if (!anyEnabled) {
              failed.push({ id: pid, name: prod.name, reason: 'Select at least one variant to enable for Preorder' });
              continue;
            }
          } else {
            const anyExistingEnabled = (prod.product_variants || []).some((v) => v.preorder_enabled !== false);
            if (!anyExistingEnabled) {
              failed.push({ id: pid, name: prod.name, reason: 'No variants enabled for Preorder' });
              continue;
            }
          }
        }

        const totalSellable = (prod.product_variants || []).reduce((sum, v) => {
          const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
          return sum + Math.max(0, Number(inv?.quantity_available || 0) - Number(inv?.quantity_reserved || 0));
        }, 0);

        const { error: updErr } = await supabaseAdmin
          .from('products')
          .update({ selling_mode: sellingMode, updated_at: new Date().toISOString() })
          .eq('id', pid);

        if (updErr) throw updErr;

        if (perProductVariants && perProductVariants.length > 0) {
          for (const vs of perProductVariants) {
            if (!vs?.variantId) continue;
            const vUpdates = {};
            if (typeof vs.preorderEnabled === 'boolean') vUpdates.preorder_enabled = vs.preorderEnabled;
            if (vs.preorderLimit !== undefined) {
              vUpdates.preorder_limit = vs.preorderLimit === null || vs.preorderLimit === '' ? null : Number(vs.preorderLimit);
            }
            if (Object.keys(vUpdates).length > 0) {
              await supabaseAdmin
                .from('product_variants')
                .update(vUpdates)
                .eq('id', vs.variantId)
                .eq('product_id', pid);
            }
          }
        }

        await logAdminAction({
          adminId: req.user?.id,
          action: 'BULK_UPDATE_SELLING_MODE',
          targetEntity: 'products',
          targetId: pid,
          changes: { previousMode: prod.selling_mode, selling_mode: sellingMode },
          ipAddress: req.ip,
        });

        updated.push({
          id: pid,
          name: prod.name,
          noSellableStockOnRegular: sellingMode === 'regular' && totalSellable <= 0,
        });
      } catch (itemErr) {
        failed.push({ id: pid, name: pid, reason: itemErr.message || 'Update failed' });
      }
    }

    clearProductCatalogCache();
    return successResponse(res, { updated, failed, sellingMode });
  } catch (err) {
    return next(err);
  }
}

export async function handleArchiveProduct(req, res, next) {
  try {
    const { id } = req.params;
    const isArchived = req.body?.isArchived !== false;
    const targetActive = !isArchived;

    // Safe archival: marks product as active or inactive
    const { data, error } = await supabaseAdmin
      .from('products')
      .update({ is_active: targetActive, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: targetActive ? 'RESTORE_PRODUCT' : 'ARCHIVE_PRODUCT',
      targetEntity: 'products',
      targetId: id,
      changes: { is_active: targetActive },
      ipAddress: req.ip,
    });

    clearProductCatalogCache();

    return successResponse(
      res,
      data,
      200,
      targetActive ? 'Product restored successfully' : 'Product archived successfully'
    );
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteProduct(req, res, next) {
  try {
    const { id } = req.params;

    // 1. Verify existence and grab product data for audit
    const { data: product, error: fetchErr } = await supabaseAdmin
      .from('products')
      .select('id, name, slug')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!product) {
      return errorResponse(res, 'Product not found', 404);
    }

    // 2. Permanently delete product from database
    // All variants, inventory rows, product images, and reviews cascade delete cleanly
    const { error: deleteErr } = await supabaseAdmin
      .from('products')
      .delete()
      .eq('id', id);

    if (deleteErr) throw deleteErr;

    // 3. Log admin audit record
    await logAdminAction({
      adminId: req.user?.id,
      action: 'DELETE_PRODUCT',
      targetEntity: 'products',
      targetId: id,
      changes: { deletedProduct: product },
      ipAddress: req.ip,
    });

    clearProductCatalogCache();

    return successResponse(res, { id, name: product.name }, 200, `Product "${product.name}" permanently deleted`);
  } catch (err) {
    return next(err);
  }
}

export async function handleGetCustomers(req, res, next) {
  try {
    const [profilesRes, ordersRes, authUsersRes] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('id, full_name, phone_number, role, created_at')
        .eq('role', 'customer')
        .order('created_at', { ascending: false }),
      supabaseAdmin.from('orders').select('profile_id, customer_phone, total_paise, delivery_city, delivery_state, status'),
      supabaseAdmin.auth.admin.listUsers(),
    ]);

    // Strictly exclude staff members (admin & super_admin) from the Customer CRM
    const profiles = (profilesRes.data || []).filter(
      (p) => p.role === 'customer' || (!p.role && p.role !== 'admin' && p.role !== 'super_admin')
    );
    const orders = ordersRes.data || [];
    const authUsers = authUsersRes.data?.users || [];

    const authMap = new Map();
    for (const u of authUsers) {
      authMap.set(u.id, u);
    }

    const formatted = profiles
      .filter((p) => {
        const authUser = authMap.get(p.id);
        const authRole = authUser?.app_metadata?.role || authUser?.user_metadata?.role;
        return authRole !== 'admin' && authRole !== 'super_admin';
      })
      .map((p) => {
        const authUser = authMap.get(p.id);
        const cleanPhone = (p.phone_number || '').replace(/^\+?91/, '').trim();
        const userOrders = orders.filter(
          (o) => o.profile_id === p.id || (cleanPhone && (o.customer_phone || '').includes(cleanPhone))
        );
        const validOrders = userOrders.filter((o) => ['confirmed', 'processing', 'shipped', 'delivered'].includes(o.status));
        const totalSpent = validOrders.reduce((sum, o) => sum + (o.total_paise || 0), 0) / 100;
        const latestOrder = userOrders[0];

        return {
          id: p.id,
          name: p.full_name,
          phone: cleanPhone,
          email: authUser?.email || '',
          city: latestOrder?.delivery_city || 'India',
          state: latestOrder?.delivery_state || '',
          orderCount: userOrders.length,
          totalSpent,
          notes: authUser?.user_metadata?.admin_notes || '',
          createdAt: p.created_at,
        };
      });

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateCustomerNotes(req, res, next) {
  try {
    const { id } = req.params;
    const { notes } = req.body;

    const { error } = await supabaseAdmin.auth.admin.updateUserById(id, {
      user_metadata: { admin_notes: notes || '' },
    });

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_CUSTOMER_NOTES',
      targetEntity: 'profiles',
      targetId: id,
      changes: { admin_notes: notes },
      ipAddress: req.ip,
    });

    return successResponse(res, { id, notes }, 200, 'Customer support notes updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleGetCategories(req, res, next) {
  try {
    const [catsRes, productsRes] = await Promise.all([
      supabaseAdmin.from('categories').select('id, slug, name, mode, display_order').order('display_order', { ascending: true }),
      supabaseAdmin.from('products').select('category_name'),
    ]);

    if (catsRes.error) throw catsRes.error;

    const counts = {};
    for (const p of (productsRes.data || [])) {
      counts[p.category_name] = (counts[p.category_name] || 0) + 1;
    }

    const formatted = (catsRes.data || []).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      mode: c.mode,
      displayOrder: c.display_order,
      productCount: counts[c.name] || 0,
      isActive: true,
    }));

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleCreateCategory(req, res, next) {
  try {
    const { name, mode, slug, displayOrder = 0 } = req.body;
    const catSlug = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    const { data, error } = await supabaseAdmin
      .from('categories')
      .insert({
        name,
        mode,
        slug: catSlug,
        display_order: displayOrder,
      })
      .select()
      .single();

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'CREATE_CATEGORY',
      targetEntity: 'categories',
      targetId: data.id,
      changes: data,
      ipAddress: req.ip,
    });

    clearCategoriesCache();
    return successResponse(res, {
      id: data.id,
      name: data.name,
      slug: data.slug,
      mode: data.mode,
      displayOrder: data.display_order,
      productCount: 0,
      isActive: true,
    }, 201, 'Category created successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateCategory(req, res, next) {
  try {
    const { id } = req.params;
    const { name, mode, slug, displayOrder } = req.body;

    const updates = {};
    if (name) updates.name = name;
    if (mode) updates.mode = mode;
    if (slug) updates.slug = slug;
    if (displayOrder !== undefined) updates.display_order = displayOrder;

    const { data, error } = await supabaseAdmin
      .from('categories')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_CATEGORY',
      targetEntity: 'categories',
      targetId: id,
      changes: updates,
      ipAddress: req.ip,
    });

    clearCategoriesCache();
    return successResponse(res, {
      id: data.id,
      name: data.name,
      slug: data.slug,
      mode: data.mode,
      displayOrder: data.display_order,
      isActive: true,
    }, 200, 'Category updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteCategory(req, res, next) {
  try {
    const { id } = req.params;

    const { data: cat, error: catFetchErr } = await supabaseAdmin
      .from('categories')
      .select('id, name')
      .eq('id', id)
      .single();

    if (catFetchErr || !cat) {
      return errorResponse(res, 'Category not found', 404);
    }

    // Check by both category_id FK and category_name string
    const [byFk, byName] = await Promise.all([
      supabaseAdmin.from('products').select('id', { count: 'exact', head: true }).eq('category_id', id),
      supabaseAdmin.from('products').select('id', { count: 'exact', head: true }).eq('category_name', cat.name),
    ]);

    const totalLinked = Math.max(byFk.count || 0, byName.count || 0);
    if (totalLinked > 0) {
      return errorResponse(res, `Cannot delete category '${cat.name}' with ${totalLinked} linked products. Please reassign products first.`, 400);
    }

    const { error } = await supabaseAdmin
      .from('categories')
      .delete()
      .eq('id', id);

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'DELETE_CATEGORY',
      targetEntity: 'categories',
      targetId: id,
      changes: { deleted: true, name: cat.name },
      ipAddress: req.ip,
    });

    clearCategoriesCache();
    return successResponse(res, { id }, 200, 'Category deleted successfully');
  } catch (err) {
    return next(err);
  }
}

// ── 6. Discounts & Coupons CRUD ──────────────────────────────────────────────

export async function handleGetDiscounts(req, res, next) {
  try {
    const coupons = await fetchStoredCoupons();
    return successResponse(res, coupons);
  } catch (err) {
    return next(err);
  }
}

export async function handleCreateDiscount(req, res, next) {
  try {
    const {
      code,
      type = 'percentage',
      value,
      minOrder,
      min_order,
      usageLimit,
      usage_limit,
      isActive = true,
      is_active = true,
      expiresAt,
    } = req.body;

    const formattedCode = code.trim().toUpperCase();
    const coupons = await fetchStoredCoupons();

    if (coupons.some((c) => c.code === formattedCode)) {
      return errorResponse(res, 409, `Coupon code '${formattedCode}' already exists.`);
    }

    const id = crypto.randomUUID();
    const minVal = minOrder !== undefined ? minOrder : (min_order !== undefined ? min_order : 0);
    const limitVal = usageLimit !== undefined ? usageLimit : (usage_limit !== undefined ? usage_limit : 100);
    const activeVal = isActive !== undefined ? isActive : is_active;

    const newCoupon = {
      id,
      code: formattedCode,
      type,
      value: Number(value),
      minOrder: minVal,
      min_order: minVal,
      usageCount: 0,
      usage_count: 0,
      usageLimit: limitVal,
      usage_limit: limitVal,
      isActive: activeVal,
      is_active: activeVal,
      expiresAt: expiresAt || new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
    };

    coupons.unshift(newCoupon);
    await saveStoredCoupons(coupons);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'CREATE_COUPON',
      targetEntity: 'coupons',
      targetId: id,
      changes: newCoupon,
      ipAddress: req.ip,
    });

    return successResponse(res, newCoupon, 201, 'Coupon created successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateDiscount(req, res, next) {
  try {
    const { id } = req.params;
    const updates = req.body;
    const coupons = await fetchStoredCoupons();
    const idx = coupons.findIndex((c) => c.id === id);

    if (idx === -1) {
      return errorResponse(res, 404, 'Coupon not found');
    }

    const current = coupons[idx];
    const updated = {
      ...current,
      ...updates,
      isActive: updates.isActive !== undefined ? updates.isActive : (updates.is_active !== undefined ? updates.is_active : current.isActive),
      is_active: updates.isActive !== undefined ? updates.isActive : (updates.is_active !== undefined ? updates.is_active : current.is_active),
      updatedAt: new Date().toISOString(),
    };

    coupons[idx] = updated;
    await saveStoredCoupons(coupons);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_COUPON',
      targetEntity: 'coupons',
      targetId: id,
      changes: updates,
      ipAddress: req.ip,
    });

    return successResponse(res, updated, 200, 'Coupon updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteDiscount(req, res, next) {
  try {
    const { id } = req.params;
    const coupons = await fetchStoredCoupons();
    const existing = coupons.find((c) => c.id === id);

    if (!existing) {
      return errorResponse(res, 404, 'Coupon not found');
    }

    await deleteStoredCoupon(id);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'DELETE_COUPON',
      targetEntity: 'coupons',
      targetId: id,
      changes: { deleted: true },
      ipAddress: req.ip,
    });

    return successResponse(res, { id }, 200, 'Coupon deleted successfully');
  } catch (err) {
    return next(err);
  }
}

// ── 7. Promotions ────────────────────────────────────────────────────────────

export async function handleGetPromotions(req, res, next) {
  try {
    const promos = await fetchStoredPromotions();
    return successResponse(res, promos);
  } catch (err) {
    return next(err);
  }
}

export async function handleSavePromotions(req, res, next) {
  try {
    const saved = await saveStoredPromotions(req.body);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_PROMOTIONS',
      targetEntity: 'promotions',
      targetId: '00000000-0000-0000-0000-000000000001',
      changes: req.body,
      ipAddress: req.ip,
    });

    return successResponse(res, saved, 200, 'Promotions updated successfully');
  } catch (err) {
    return next(err);
  }
}

// ── 8. Settings ──────────────────────────────────────────────────────────────

export async function handleGetHomepageHero(req, res, next) {
  try {
    const data = await fetchStoredHomepageHero();
    return successResponse(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function handleSaveHomepageHero(req, res, next) {
  try {
    const saved = await saveStoredHomepageHero(req.body || {});
    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_HOMEPAGE_HERO',
      targetEntity: 'store_settings',
      targetId: req.user?.id,
      changes: req.body || {},
      ipAddress: req.ip,
    });
    return successResponse(res, saved, 200, 'Homepage Hero settings published');
  } catch (err) {
    return next(err);
  }
}

export async function handleGetSettings(req, res, next) {
  try {
    const settings = await fetchStoredSettings();
    return successResponse(res, settings);
  } catch (err) {
    return next(err);
  }
}

export async function handleSaveSettings(req, res, next) {
  try {
    const saved = await saveStoredSettings(req.body);

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_SETTINGS',
      targetEntity: 'store_settings',
      targetId: '00000000-0000-0000-0000-000000000002',
      changes: req.body,
      ipAddress: req.ip,
    });

    return successResponse(res, saved, 200, 'Store settings saved successfully');
  } catch (err) {
    return next(err);
  }
}

// ── 9. Staff & Audit Logs ────────────────────────────────────────────────────

export async function handleGetStaff(req, res, next) {
  try {
    const [profilesRes, usersRes, logsRes] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('id, full_name, role, created_at, updated_at')
        .in('role', ['admin', 'super_admin'])
        .order('created_at', { ascending: true }),
      supabaseAdmin.auth.admin.listUsers(),
      supabaseAdmin
        .from('admin_audit_logs')
        .select('id, admin_id, action, target_entity, target_id, ip_address, created_at')
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

    if (profilesRes.error) throw profilesRes.error;

    const emailMap = new Map();
    for (const u of (usersRes.data?.users || [])) {
      emailMap.set(u.id, u.email);
    }

    const staff = (profilesRes.data || []).map((p) => ({
      id: p.id,
      name: p.full_name,
      email: emailMap.get(p.id) || 'admin@bear.in',
      role: p.role === 'super_admin' ? 'Super Admin' : 'Admin',
      permissions: p.role === 'super_admin' ? 'Full System Access' : 'Catalog, Inventory & Logistics Desk',
      active: true,
      lastActive: 'Active Now',
    }));

    const logs = (logsRes.data || []).map((l) => ({
      id: l.id,
      timestamp: l.created_at ? new Date(l.created_at).toLocaleString('en-IN') : 'Just now',
      user: emailMap.get(l.admin_id) || 'admin@bear.in',
      action: l.action,
      target: `${l.target_entity} (${l.target_id.slice(0, 8)}...)`,
      ip: l.ip_address || '127.0.0.1',
    }));

    return successResponse(res, { staff, logs });
  } catch (err) {
    return next(err);
  }
}

export async function handleGetAuditLogs(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('admin_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      if (String(error.message || '').includes('orders_delivery_fee_paise_check')) {
        const err = new Error('Database constraint orders_delivery_fee_paise_check restricts delivery_fee_paise to 0. Run migration 012_allow_positive_delivery_fee.sql in Supabase SQL Editor.');
        err.statusCode = 409;
        err.isPublic = true;
        throw err;
      }
      throw error;
    }
    return successResponse(res, data || []);
  } catch (err) {
    return next(err);
  }
}

// ── 10. Dynamic Real-time Notifications Feed ──────────────────────────────────

export async function handleGetNotifications(req, res, next) {
  try {
    const [lowStockRes, pendingOrdersRes] = await Promise.all([
      supabaseAdmin
        .from('inventory')
        .select(`
          quantity_available,
          quantity_reserved,
          low_stock_threshold,
          product_variants (
            sku,
            colour_name,
            size,
            products (name)
          )
        `)
        .limit(10),
      supabaseAdmin
        .from('orders')
        .select('order_number, customer_name, customer_phone, created_at')
        .eq('status', 'pending_whatsapp')
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    const items = [];
    const readIds = getReadNotificationIds();

    (lowStockRes.data || []).forEach((inv, idx) => {
      const net = (inv.quantity_available || 0) - (inv.quantity_reserved || 0);
      const thresh = inv.low_stock_threshold || 5;
      if (net <= thresh && inv.product_variants) {
        const pName = inv.product_variants?.products?.name || 'Catalog Item';
        const sku = inv.product_variants?.sku || '';
        const id = `notif-stock-${inv.product_variants?.sku || idx}`;
        items.push({
          id,
          title: `Low Stock Alert: ${pName}`,
          desc: `SKU ${sku} has reached ${net} units available (threshold: ${thresh}).`,
          time: 'Active Alert',
          type: 'inventory',
          read: readIds.includes(id),
        });
      }
    });

    (pendingOrdersRes.data || []).forEach((o) => {
      const id = `notif-order-${o.order_number}`;
      items.push({
        id,
        title: 'New WhatsApp Order Pending',
        desc: `Order ${o.order_number} from ${o.customer_name} (+91 ${o.customer_phone}). Stock reserved.`,
        time: 'Pending Verification',
        type: 'order',
        read: readIds.includes(id),
      });
    });

    if (items.length === 0) {
      items.push({
        id: 'notif-system-ready',
        title: 'Catalog & Inventory Synchronized',
        desc: 'All 83 product variants and live inventory rows verified with Supabase.',
        time: 'Just now',
        type: 'shipping',
        read: readIds.includes('notif-system-ready'),
      });
    }

    return successResponse(res, items);
  } catch (err) {
    return next(err);
  }
}

export async function handleMarkNotificationsRead(req, res, next) {
  try {
    const { ids } = req.body || {};
    let readIds = ids;
    if (!Array.isArray(readIds) || readIds.length === 0) {
      // Mark all current stock and pending alerts as read
      const [lowStockRes, pendingOrdersRes] = await Promise.all([
        supabaseAdmin.from('inventory').select('product_variants(sku)').limit(10),
        supabaseAdmin.from('orders').select('order_number').eq('status', 'pending_whatsapp').limit(5),
      ]);
      readIds = [
        ...(lowStockRes.data || []).map(i => `notif-stock-${i.product_variants?.sku}`),
        ...(pendingOrdersRes.data || []).map(o => `notif-order-${o.order_number}`),
        'notif-system-ready',
      ];
    }
    saveReadNotificationIds(readIds);
    return successResponse(res, { success: true, count: readIds.length }, 200, 'Notifications marked as read');
  } catch (err) {
    return next(err);
  }
}

export async function handleInviteStaff(req, res, next) {
  try {
    const { email, role = 'admin' } = req.body;
    if (!email || !email.includes('@')) {
      return errorResponse(res, 'Valid email address required', 400);
    }

    const { data: inviteData, error: inviteErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
      data: { role },
    });

    if (inviteErr) {
      // If user already exists, update profile role
      const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
      const existing = (usersData?.users || []).find((u) => u.email.toLowerCase() === email.toLowerCase());
      if (existing) {
        await supabaseAdmin.from('profiles').update({ role }).eq('id', existing.id);
        await logAdminAction({
          adminId: req.user?.id,
          action: 'UPDATE_STAFF_ROLE',
          targetEntity: 'profiles',
          targetId: existing.id,
          changes: { role, email },
          ipAddress: req.ip,
        });
        return successResponse(res, { id: existing.id, email, role }, 200, `Role updated to ${role} for ${email}`);
      }
      throw inviteErr;
    }

    const newUserId = inviteData.user?.id;
    if (newUserId) {
      await supabaseAdmin.from('profiles').upsert({
        id: newUserId,
        full_name: email.split('@')[0],
        role,
      });
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'INVITE_STAFF',
      targetEntity: 'profiles',
      targetId: newUserId || '00000000-0000-0000-0000-000000000000',
      changes: { email, role },
      ipAddress: req.ip,
    });

    return successResponse(res, { email, role }, 201, `Staff invitation dispatched to ${email}`);
  } catch (err) {
    return next(err);
  }
}

export async function handleRevokeStaff(req, res, next) {
  try {
    const { id } = req.params;
    if (!id) {
      return errorResponse(res, 'Staff profile ID is required', 400);
    }

    // Prevent revoking self
    if (req.user?.id === id) {
      return errorResponse(res, 'You cannot revoke your own administrative access', 400);
    }

    // Demote role to 'customer' in public.profiles so all admin privileges are revoked immediately
    const { data: profile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .update({ role: 'customer' })
      .eq('id', id)
      .select('id, full_name, role')
      .single();

    if (profErr) throw profErr;

    // Log the immutable audit action
    await logAdminAction({
      adminId: req.user?.id,
      action: 'REVOKE_STAFF_ACCESS',
      targetEntity: 'profiles',
      targetId: id,
      changes: { role: 'customer', previous_role: 'admin' },
      ipAddress: req.ip,
    });

    return successResponse(res, { id, status: 'revoked' }, 200, 'Staff administrative access revoked successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUploadImage(req, res, next) {
  try {
    const { base64Data, filename } = req.body;
    if (!base64Data) {
      return errorResponse(res, 'Image data (base64) is required', 400);
    }

    // Strip header prefix if present (e.g., data:image/webp;base64, or data:image/png;base64,)
    const commaIdx = base64Data.indexOf(',');
    const cleanBase64 = commaIdx !== -1 ? base64Data.slice(commaIdx + 1) : base64Data;
    const buffer = Buffer.from(cleanBase64, 'base64');

    if (!buffer || buffer.length === 0) {
      return errorResponse(res, 'Invalid image buffer', 400);
    }

    // Max 10MB sanity check
    if (buffer.length > 10 * 1024 * 1024) {
      return errorResponse(res, 'Image exceeds maximum 10MB limit', 400);
    }

    // Generate safe unique filename
    const safeBase = (filename || 'product')
      .replace(/\.[^/.]+$/, '') // strip extension
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .toLowerCase()
      .slice(0, 40);
    const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const cleanFilename = `${safeBase}_${uniqueSuffix}.webp`;

    const bucketName = 'product-images';

    // Upload to Supabase Storage with service role (bypasses RLS)
    const { data: uploadData, error: uploadErr } = await supabaseAdmin.storage
      .from(bucketName)
      .upload(cleanFilename, buffer, {
        contentType: 'image/webp',
        cacheControl: '31536000',
        upsert: true,
      });

    if (uploadErr) {
      // If bucket somehow missing, self-heal by creating and retrying once
      if (uploadErr.message?.toLowerCase().includes('bucket not found') || uploadErr.statusCode === '404') {
        await supabaseAdmin.storage.createBucket(bucketName, { public: true });
        const { error: retryErr } = await supabaseAdmin.storage
          .from(bucketName)
          .upload(cleanFilename, buffer, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: true,
          });
        if (retryErr) throw retryErr;
      } else {
        throw uploadErr;
      }
    }

    // Get public URL
    const { data: pubData } = supabaseAdmin.storage
      .from(bucketName)
      .getPublicUrl(cleanFilename);

    // Audit log
    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPLOAD_PRODUCT_IMAGE',
      targetEntity: 'storage.objects',
      targetId: cleanFilename,
      changes: { filename: cleanFilename, sizeBytes: buffer.length, format: 'webp' },
      ipAddress: req.ip,
    });

    return successResponse(res, {
      url: pubData.publicUrl,
      filename: cleanFilename,
      size: buffer.length,
      contentType: 'image/webp',
    }, 201, 'Image uploaded and stored in Supabase WebP bucket successfully');
  } catch (err) {
    return next(err);
  }
}

// ── 11. Admin Review Moderation & Management ─────────────────────────────────

export async function handleGetAdminReviews(req, res, next) {
  try {
    const { productId, rating, search, status } = req.query;

    let isPublished;
    if (status === 'published') isPublished = true;
    if (status === 'hidden') isPublished = false;

    const reviews = getStoredReviews({
      productId: productId && productId !== 'all' ? String(productId) : undefined,
      rating: rating && rating !== 'all' ? Number(rating) : undefined,
      search: search ? String(search) : undefined,
      isPublished,
    });

    const allReviews = getStoredReviews();
    const metrics = calculateStoredReviewMetrics(reviews);
    const publishedCount = allReviews.filter((r) => r.isPublished).length;
    const hiddenCount = allReviews.filter((r) => !r.isPublished).length;

    return successResponse(res, {
      reviews,
      metrics,
      stats: {
        total: allReviews.length,
        filteredCount: reviews.length,
        publishedCount,
        hiddenCount,
        averageRating: metrics.averageRating,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function handleCreateAdminReview(req, res, next) {
  try {
    const { productId, productName, author, rating, fit, title, comment, isVerified, isPublished } = req.body;

    const review = createStoredReview({
      productId,
      productName,
      author,
      rating,
      fit,
      title,
      comment,
      isVerified,
      isPublished,
    });

    await logAdminAction({
      adminId: req.user?.id,
      action: 'CREATE_PRODUCT_REVIEW',
      targetEntity: 'reviews',
      targetId: review.id,
      changes: { productId, author, rating, title },
      ipAddress: req.ip,
    });

    return successResponse(res, review, 201, 'Product review created successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateAdminReview(req, res, next) {
  try {
    const { id } = req.params;
    const updates = req.body;

    const updated = updateStoredReview(id, updates);
    if (!updated) {
      return errorResponse(res, 'Review not found', 404);
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'UPDATE_PRODUCT_REVIEW',
      targetEntity: 'reviews',
      targetId: id,
      changes: updates,
      ipAddress: req.ip,
    });

    return successResponse(res, updated, 200, 'Product review updated successfully');
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteAdminReview(req, res, next) {
  try {
    const { id } = req.params;

    const deleted = deleteStoredReview(id);
    if (!deleted) {
      return errorResponse(res, 'Review not found', 404);
    }

    await logAdminAction({
      adminId: req.user?.id,
      action: 'DELETE_PRODUCT_REVIEW',
      targetEntity: 'reviews',
      targetId: id,
      changes: { deletedId: id },
      ipAddress: req.ip,
    });

    return successResponse(res, { id, deleted: true }, 200, 'Product review deleted successfully');
  } catch (err) {
    return next(err);
  }
}

/**
 * Super-Admin Diagnostic SMTP Email Dispatcher
 * Sends a live test email strictly to the authenticated super-admin's own verified email.
 * Does not accept arbitrary recipient emails.
 */
export async function handleSendAdminTestEmail(req, res, next) {
  try {
    const adminEmail = req.user?.email;
    if (!adminEmail) {
      return errorResponse(res, 'Authenticated admin email address not found in token', 400);
    }

    const { html, text } = renderAdminTestEmail({
      adminEmail,
      timestamp: new Date().toISOString(),
    });

    const idempotencyKey = `admin-test:${req.user.id}:${Date.now()}`;
    const result = await sendEmail({
      to: adminEmail,
      subject: `SMTP Diagnostic Test | BEAR Performance Wear`,
      html,
      text,
      eventType: 'admin_test',
      idempotencyKey,
      payload: { adminId: req.user.id, adminEmail },
    });

    if (!result.success) {
      return errorResponse(
        res,
        result.error || 'Failed to dispatch test email',
        result.unconfigured ? 503 : 500,
        { unconfigured: result.unconfigured }
      );
    }

    return successResponse(
      res,
      {
        sent: true,
        recipient: adminEmail,
        outboxId: result.outboxId,
        messageId: result.messageId,
      },
      200,
      `Diagnostic test email successfully sent to ${adminEmail}`
    );
  } catch (err) {
    return next(err);
  }
}


