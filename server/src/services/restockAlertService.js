import { supabaseAdmin } from '../config/supabase.js';
import { sendEmail } from './emailService.js';
import { env } from '../config/env.js';

export async function getCustomerRestockAlerts(profileId) {
  const { data, error } = await supabaseAdmin
    .from('restock_alerts')
    .select('id, product_id, variant_id, is_active, notified_at, created_at, updated_at')
    .eq('profile_id', profileId)
    .eq('is_active', true);

  if (error) throw error;
  return data || [];
}

export async function subscribeRestockAlert({ profileId, email, variantId }) {
  const { data: variant, error: varErr } = await supabaseAdmin
    .from('product_variants')
    .select('id, product_id, colour_name, size, products!inner(id, name, slug, selling_mode, is_active)')
    .eq('id', variantId)
    .single();

  if (varErr || !variant) {
    const err = new Error('Selected product variant was not found.');
    err.statusCode = 404;
    err.isPublic = true;
    throw err;
  }

  const { data, error } = await supabaseAdmin
    .from('restock_alerts')
    .upsert(
      {
        profile_id: profileId,
        product_id: variant.product_id,
        variant_id: variant.id,
        email: email || null,
        is_active: true,
        notified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'profile_id,variant_id' }
    )
    .select('id, product_id, variant_id, is_active, created_at, updated_at')
    .single();

  if (error) throw error;
  return data;
}

export async function unsubscribeRestockAlert({ profileId, variantId }) {
  const { data, error } = await supabaseAdmin
    .from('restock_alerts')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('profile_id', profileId)
    .eq('variant_id', variantId)
    .select('id, variant_id, is_active')
    .maybeSingle();

  if (error) throw error;
  return data || { variant_id: variantId, is_active: false };
}

/**
 * Triggers back-in-stock email notifications for variants that are now
 * active, in regular selling mode, and have sellable physical stock (> 0).
 */
export async function triggerRestockAlertsForVariants(variantIds = []) {
  const uniqueIds = Array.from(new Set((variantIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return { notified: 0 };

  const { data: variants, error: vErr } = await supabaseAdmin
    .from('product_variants')
    .select(`
      id, product_id, colour_name, size,
      products!inner(id, name, slug, is_active, selling_mode),
      inventory(quantity_available, quantity_reserved)
    `)
    .in('id', uniqueIds);

  if (vErr || !variants) return { notified: 0 };

  const eligibleVariants = variants.filter((v) => {
    const prod = v.products;
    const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
    const sellable = Math.max(0, Number(inv?.quantity_available || 0) - Number(inv?.quantity_reserved || 0));
    return prod?.is_active && prod?.selling_mode === 'regular' && sellable > 0;
  });

  if (eligibleVariants.length === 0) return { notified: 0 };

  const eligibleIds = eligibleVariants.map((v) => v.id);
  const variantMap = new Map(eligibleVariants.map((v) => [v.id, v]));

  const { data: alerts, error: aErr } = await supabaseAdmin
    .from('restock_alerts')
    .select('id, profile_id, variant_id, email, updated_at')
    .in('variant_id', eligibleIds)
    .eq('is_active', true);

  if (aErr || !alerts || alerts.length === 0) return { notified: 0 };

  const storefrontBase = ((env.STOREFRONT_URL && !env.STOREFRONT_URL.includes('localhost')) ? env.STOREFRONT_URL : 'https://the-bear-company-j8v6.vercel.app').replace(/\/+$/, '');
  let notified = 0;

  for (const alert of alerts) {
    const v = variantMap.get(alert.variant_id);
    if (!v) continue;

    let recipientEmail = alert.email;
    if (!recipientEmail && alert.profile_id) {
      try {
        const { data: userRec } = await supabaseAdmin.auth.admin.getUserById(alert.profile_id);
        recipientEmail = userRec?.user?.email || null;
      } catch {}
    }

    const productUrl = `${storefrontBase}/#/product/${encodeURIComponent(v.products.slug)}?colour=${encodeURIComponent(v.colour_name)}&size=${encodeURIComponent(v.size)}`;

    if (recipientEmail) {
      try {
        await sendEmail({
          to: recipientEmail,
          subject: `Back in Stock: ${v.products.name} (${v.colour_name} / ${v.size}) | BEAR`,
          html: `<p>Good news! <strong>${v.products.name}</strong> (${v.colour_name}, Size ${v.size}) is back in stock for regular sale.</p><p><a href="${productUrl}">View Product</a></p>`,
          text: `${v.products.name} (${v.colour_name}, Size ${v.size}) is back in stock: ${productUrl}`,
          eventType: 'restock_alert',
          idempotencyKey: `restock:${alert.id}:${alert.updated_at}`,
          payload: { alertId: alert.id, variantId: alert.variant_id },
        });
      } catch (mailErr) {
        console.warn('[RestockAlert] Email dispatch warning:', mailErr.message);
      }
    }

    await supabaseAdmin
      .from('restock_alerts')
      .update({ is_active: false, notified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', alert.id);

    notified++;
  }

  return { notified };
}

export async function triggerRestockAlertsForProduct(productId) {
  if (!productId) return { notified: 0 };
  const { data: variants } = await supabaseAdmin
    .from('product_variants')
    .select('id')
    .eq('product_id', productId);
  return triggerRestockAlertsForVariants((variants || []).map((v) => v.id));
}
