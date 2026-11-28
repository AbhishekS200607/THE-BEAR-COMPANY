import { verifyGuestOrderToken } from '../utils/crypto.js';
import { supabaseAdmin } from '../config/supabase.js';
import { successResponse, errorResponse } from '../utils/response.js';

export async function handleGetProfile(req, res, next) {
  try {
    let { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, phone_number, role, created_at')
      .eq('id', req.user.id)
      .maybeSingle();

    if (error) throw error;

    if (!profile) {
      const fullName = req.user.user_metadata?.full_name || 'Athlete';
      const cleanPhone = (req.user.phone || '').replace(/[^0-9]/g, '').slice(-10) || null;

      const { data: healedProfile } = await supabaseAdmin
        .from('profiles')
        .upsert({
          id: req.user.id,
          full_name: fullName,
          phone_number: cleanPhone,
          role: 'customer',
          updated_at: new Date().toISOString(),
        })
        .select('id, full_name, phone_number, role, created_at')
        .maybeSingle();

      profile = healedProfile || {
        id: req.user.id,
        full_name: fullName,
        phone_number: cleanPhone,
        role: 'customer',
        created_at: new Date().toISOString(),
      };
    }

    return successResponse(res, {
      ...profile,
      email: req.user.email || null,
    });
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateProfile(req, res, next) {
  try {
    const { fullName, phoneNumber } = req.body;
    const updates = {};
    if (fullName) updates.full_name = fullName.trim();
    if (phoneNumber) updates.phone_number = phoneNumber.trim();

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.user.id)
      .select('id, full_name, phone_number, role')
      .single();

    if (error) throw error;

    return successResponse(res, data, 200, 'Profile updated');
  } catch (err) {
    return next(err);
  }
}

export async function handleGetAddresses(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('addresses')
      .select('*')
      .eq('profile_id', req.user.id)
      .order('is_default', { ascending: false });

    if (error) throw error;
    return successResponse(res, data || []);
  } catch (err) {
    return next(err);
  }
}

export async function handleAddAddress(req, res, next) {
  try {
    const { label, fullName, phoneNumber, line1, line2, city, state, pincode, isDefault } = req.body;

    if (isDefault) {
      await supabaseAdmin
        .from('addresses')
        .update({ is_default: false })
        .eq('profile_id', req.user.id);
    }

    const { data, error } = await supabaseAdmin
      .from('addresses')
      .insert({
        profile_id: req.user.id,
        label: label || 'Home',
        full_name: fullName,
        phone_number: phoneNumber,
        line1,
        line2: line2 || null,
        city,
        state,
        pincode,
        is_default: !!isDefault,
      })
      .select()
      .single();

    if (error) throw error;
    return successResponse(res, data, 201, 'Address added');
  } catch (err) {
    return next(err);
  }
}

export async function handleUpdateAddress(req, res, next) {
  try {
    const { id } = req.params;
    const { label, fullName, phoneNumber, line1, line2, city, state, pincode, isDefault } = req.body;

    const { data: existing, error: findError } = await supabaseAdmin
      .from('addresses')
      .select('id')
      .eq('id', id)
      .eq('profile_id', req.user.id)
      .single();

    if (findError || !existing) {
      return errorResponse(res, 'Address not found or unauthorized', 404);
    }

    if (isDefault) {
      await supabaseAdmin
        .from('addresses')
        .update({ is_default: false })
        .eq('profile_id', req.user.id);
    }

    const updates = {};
    if (label !== undefined) updates.label = label;
    if (fullName !== undefined) updates.full_name = fullName;
    if (phoneNumber !== undefined) updates.phone_number = phoneNumber;
    if (line1 !== undefined) updates.line1 = line1;
    if (line2 !== undefined) updates.line2 = line2;
    if (city !== undefined) updates.city = city;
    if (state !== undefined) updates.state = state;
    if (pincode !== undefined) updates.pincode = pincode;
    if (isDefault !== undefined) updates.is_default = !!isDefault;

    const { data, error } = await supabaseAdmin
      .from('addresses')
      .update(updates)
      .eq('id', id)
      .eq('profile_id', req.user.id)
      .select()
      .single();

    if (error) throw error;
    return successResponse(res, data, 200, 'Address updated');
  } catch (err) {
    return next(err);
  }
}

export async function handleDeleteAddress(req, res, next) {
  try {
    const { id } = req.params;
    const { error } = await supabaseAdmin
      .from('addresses')
      .delete()
      .eq('id', id)
      .eq('profile_id', req.user.id);

    if (error) throw error;
    return successResponse(res, null, 200, 'Address deleted');
  } catch (err) {
    return next(err);
  }
}

export async function handleGetCustomerOrders(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select(`
        id,
        order_number,
        status,
        subtotal_paise,
        total_paise,
        carrier_name,
        tracking_number,
        tracking_url,
        created_at,
        order_items (
          product_name,
          sku,
          colour_name,
          size,
          quantity,
          unit_price_paise,
          total_price_paise
        )
      `)
      .eq('profile_id', req.user.id)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const formatted = (data || []).map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      status: o.status,
      total: o.total_paise / 100,
      carrier: o.carrier_name,
      trackingNumber: o.tracking_number,
      trackingUrl: o.tracking_url,
      createdAt: o.created_at,
      items: (o.order_items || []).map((i) => ({
        name: i.product_name,
        size: i.size,
        colour: i.colour_name,
        quantity: i.quantity,
        price: i.unit_price_paise / 100,
      })),
    }));

    return successResponse(res, formatted);
  } catch (err) {
    return next(err);
  }
}

export async function handleClaimGuestOrders(req, res, next) {
  try {
    const { orderId, orderNumber, claimToken } = req.body || {};
    if (!verifyGuestOrderToken(claimToken, orderId, orderNumber, 'claim').valid) {
      return errorResponse(res, 'Valid order claim proof required', 403);
    }
    const { data, error } = await supabaseAdmin.from('orders')
      .update({ profile_id: req.user.id })
      .eq('id', orderId).eq('order_number', orderNumber).is('profile_id', null)
      .select('id, order_number');
    if (error) throw error;
    return successResponse(res, { claimedCount: data.length, orders: data });
  } catch (err) { return next(err); }
}
