-- ============================================================================
-- MIGRATION: 011_five_day_expiry_and_restock_alerts.sql
-- Description:
--   1. Adds 'expired' to public.order_status enum.
--   2. Updates create_order_with_reservation to default to 7200 minutes (120h / 5 days)
--      and allow 10..10080 minutes.
--   3. Updates confirm_order_inventory to explicitly reject expired pending orders.
--   4. Updates release_expired_reservations to set status = 'expired' and release
--      physical stock or preorder capacity exactly once.
--   5. Adds public.restock_alerts and public.form_submissions tables.
-- ============================================================================

-- Note: ALTER TYPE ... ADD VALUE cannot run inside a transaction block in older Postgres
-- when immediately referenced in the same transaction; Supabase runs each statement cleanly.
ALTER TYPE public.order_status ADD VALUE IF NOT EXISTS 'expired';

BEGIN;

-- 1. Updated create_order_with_reservation (default 7200 minutes = 120 hours = 5 days)
CREATE OR REPLACE FUNCTION public.create_order_with_reservation(
    p_order_number TEXT,
    p_idempotency_key TEXT,
    p_fingerprint TEXT,
    p_profile_id UUID,
    p_customer_name TEXT,
    p_customer_phone TEXT,
    p_delivery_line1 TEXT,
    p_delivery_line2 TEXT,
    p_delivery_city TEXT,
    p_delivery_state TEXT,
    p_delivery_pincode TEXT,
    p_items JSONB,
    p_expiry_minutes INT DEFAULT 7200,
    p_customer_email TEXT DEFAULT NULL,
    p_coupon_code TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
DECLARE
    v_order_id UUID;
    v_existing_fp TEXT;
    v_item RECORD;
    v_variant RECORD;
    v_calculated_subtotal BIGINT := 0;
    v_discount_paise BIGINT := 0;
    v_total_paise BIGINT := 0;
    v_coupon RECORD;
    v_applied_coupon_code TEXT := NULL;
    v_available INT;
    v_reserved INT;
    v_has_regular BOOLEAN := FALSE;
    v_has_preorder BOOLEAN := FALSE;
    v_order_type TEXT := 'regular';
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Trusted backend required' USING ERRCODE='42501';
    END IF;

    -- Idempotency check
    SELECT id, fingerprint INTO v_order_id, v_existing_fp
    FROM public.orders WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing_fp <> p_fingerprint THEN
            RAISE EXCEPTION 'Idempotency conflict: Fingerprint mismatch for key %', p_idempotency_key;
        END IF;
        RETURN v_order_id;
    END IF;

    IF p_expiry_minutes < 10 OR p_expiry_minutes > 10080 THEN
        RAISE EXCEPTION 'Expiry duration must be between 10 and 10080 minutes.';
    END IF;

    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 25 THEN
        RAISE EXCEPTION 'Item count must be between 1 and 25.';
    END IF;

    -- Validate all items, selling modes, and calculate subtotal authoritatively
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        SELECT
            v.id,
            p.is_active,
            p.selling_mode,
            p.preorder_closing_date,
            COALESCE(v.price_override_paise, p.price_paise) AS unit_price
        INTO v_variant
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Product variant % does not exist', v_item.variant_id;
        END IF;

        IF NOT v_variant.is_active THEN
            RAISE EXCEPTION 'Product variant % belongs to an inactive or archived listing', v_item.variant_id;
        END IF;

        IF v_variant.selling_mode = 'stockout' THEN
            RAISE EXCEPTION 'Product variant % is currently out of stock', v_item.variant_id;
        END IF;

        IF v_variant.selling_mode = 'coming_soon' THEN
            RAISE EXCEPTION 'Product variant % is Coming Soon and not yet open for orders', v_item.variant_id;
        END IF;

        IF v_variant.selling_mode = 'preorder' THEN
            v_has_preorder := TRUE;
            IF v_variant.preorder_closing_date IS NOT NULL AND v_variant.preorder_closing_date < CURRENT_DATE THEN
                RAISE EXCEPTION 'Preorder window has closed for variant %', v_item.variant_id;
            END IF;
        ELSE
            v_has_regular := TRUE;
        END IF;

        v_calculated_subtotal := v_calculated_subtotal + (v_variant.unit_price * v_item.quantity);
    END LOOP;

    IF v_has_regular AND v_has_preorder THEN
        RAISE EXCEPTION 'Mixed regular and preorder carts are not supported. Please place them as separate orders.';
    END IF;

    IF v_has_preorder THEN
        v_order_type := 'preorder';
    END IF;

    -- Atomic Coupon Lock, Eligibility Check & Discount Calculation
    IF p_coupon_code IS NOT NULL AND trim(p_coupon_code) <> '' THEN
        SELECT * INTO v_coupon
        FROM public.coupons
        WHERE upper(code) = upper(trim(p_coupon_code))
        FOR UPDATE;

        IF NOT FOUND OR NOT v_coupon.is_active THEN
            RAISE EXCEPTION 'Invalid or inactive coupon code';
        END IF;

        IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now() THEN
            RAISE EXCEPTION 'Coupon code has expired';
        END IF;

        IF v_calculated_subtotal < ROUND(COALESCE(v_coupon.min_order, 0) * 100)::BIGINT THEN
            RAISE EXCEPTION 'Minimum order of ₹% required for this coupon', v_coupon.min_order;
        END IF;

        IF v_coupon.usage_limit IS NOT NULL AND v_coupon.usage_count >= v_coupon.usage_limit THEN
            RAISE EXCEPTION 'Coupon usage limit has been reached';
        END IF;

        IF v_coupon.type = 'percentage' THEN
            v_discount_paise := ROUND((v_calculated_subtotal::NUMERIC * v_coupon.value) / 100.0)::BIGINT;
        ELSE
            v_discount_paise := LEAST(v_calculated_subtotal, ROUND(v_coupon.value * 100)::BIGINT);
        END IF;

        v_applied_coupon_code := upper(trim(v_coupon.code));
    END IF;

    v_total_paise := GREATEST(0, v_calculated_subtotal - v_discount_paise);

    -- Insert Order Record
    INSERT INTO public.orders (
        order_number, idempotency_key, fingerprint, profile_id,
        customer_name, customer_email, customer_phone, delivery_line1, delivery_line2,
        delivery_city, delivery_state, delivery_pincode,
        subtotal_paise, discount_paise, delivery_fee_paise, total_paise,
        coupon_code, order_type, reservation_expires_at
    ) VALUES (
        p_order_number, p_idempotency_key, p_fingerprint, p_profile_id,
        trim(p_customer_name), lower(trim(nullif(p_customer_email, ''))), trim(p_customer_phone), trim(p_delivery_line1), p_delivery_line2,
        trim(p_delivery_city), trim(p_delivery_state), trim(p_delivery_pincode),
        v_calculated_subtotal, v_discount_paise, 0, v_total_paise,
        v_applied_coupon_code, v_order_type, now() + (p_expiry_minutes || ' minutes')::INTERVAL
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_order_id;

    IF v_order_id IS NULL THEN
        SELECT id, fingerprint INTO v_order_id, v_existing_fp
        FROM public.orders WHERE idempotency_key = p_idempotency_key;
        IF v_existing_fp <> p_fingerprint THEN
            RAISE EXCEPTION 'Idempotency conflict: Fingerprint mismatch for key %', p_idempotency_key;
        END IF;
        RETURN v_order_id;
    END IF;

    IF v_applied_coupon_code IS NOT NULL THEN
        INSERT INTO public.coupon_redemptions (coupon_id, order_id, coupon_code, discount_paise)
        VALUES (v_coupon.id, v_order_id, v_applied_coupon_code, v_discount_paise);

        UPDATE public.coupons
        SET usage_count = usage_count + 1,
            updated_at = now()
        WHERE id = v_coupon.id;
    END IF;

    -- Insert Order Items with persisted fulfillment_type
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        SELECT v.sku, v.colour_name, v.size, p.name AS product_name, p.selling_mode,
               COALESCE(v.price_override_paise, p.price_paise) AS unit_price
        INTO v_variant
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id;

        INSERT INTO public.order_items (
            order_id, variant_id, product_name, sku, colour_name, size,
            quantity, unit_price_paise, total_price_paise, fulfillment_type
        ) VALUES (
            v_order_id, v_item.variant_id, v_variant.product_name, v_variant.sku,
            v_variant.colour_name, v_variant.size, v_item.quantity,
            v_variant.unit_price, v_variant.unit_price * v_item.quantity,
            CASE WHEN v_variant.selling_mode = 'preorder' THEN 'preorder' ELSE 'regular' END
        );
    END LOOP;

    -- Lock & Reserve Inventory OR Preorder Capacity in strict ascending UUID order
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, SUM((x->>'quantity')::INT) AS quantity
        FROM jsonb_array_elements(p_items) AS x
        GROUP BY (x->>'variant_id')::UUID
        ORDER BY (x->>'variant_id')::UUID ASC
    LOOP
        SELECT v.id, v.preorder_enabled, v.preorder_limit, v.preorder_reserved, p.selling_mode
        INTO v_variant
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id
        FOR UPDATE OF v;

        IF v_variant.selling_mode = 'preorder' THEN
            IF NOT v_variant.preorder_enabled THEN
                RAISE EXCEPTION 'Preorder is disabled for variant %', v_item.variant_id;
            END IF;

            IF v_variant.preorder_limit IS NOT NULL AND (v_variant.preorder_reserved + v_item.quantity) > v_variant.preorder_limit THEN
                RAISE EXCEPTION 'Preorder limit reached for variant % (remaining: %, requested: %)',
                    v_item.variant_id, GREATEST(0, v_variant.preorder_limit - v_variant.preorder_reserved), v_item.quantity;
            END IF;

            UPDATE public.product_variants
            SET preorder_reserved = preorder_reserved + v_item.quantity
            WHERE id = v_item.variant_id;
        ELSE
            SELECT quantity_available, quantity_reserved
            INTO v_available, v_reserved
            FROM public.inventory
            WHERE variant_id = v_item.variant_id
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Inventory record not found for variant %', v_item.variant_id;
            END IF;

            IF (v_available - v_reserved) < v_item.quantity THEN
                RAISE EXCEPTION 'Insufficient stock for variant % (available: %, requested: %)',
                    v_item.variant_id, (v_available - v_reserved), v_item.quantity;
            END IF;

            UPDATE public.inventory
            SET quantity_reserved = quantity_reserved + v_item.quantity,
                updated_at = now()
            WHERE variant_id = v_item.variant_id;
        END IF;
    END LOOP;

    RETURN v_order_id;
END;
$$;

-- 2. Confirm order inventory: reject expired orders explicitly even if cron hasn't run
CREATE OR REPLACE FUNCTION public.confirm_order_inventory(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
DECLARE
    o public.orders%ROWTYPE;
    r record;
    reserved_now int;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Trusted backend required' USING ERRCODE='42501';
    END IF;

    SELECT * INTO o FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found';
    END IF;

    IF o.status <> 'pending_whatsapp' OR o.reservation_released_at IS NOT NULL THEN
        RAISE EXCEPTION 'Order cannot be confirmed (current status: %)', o.status;
    END IF;

    IF o.reservation_expires_at <= now() THEN
        RAISE EXCEPTION 'Order reservation has expired and can no longer be confirmed';
    END IF;

    FOR r IN
        SELECT variant_id, fulfillment_type, sum(quantity)::int qty
        FROM public.order_items WHERE order_id = p_order_id
        GROUP BY variant_id, fulfillment_type ORDER BY variant_id
    LOOP
        IF r.variant_id IS NULL THEN
            RAISE EXCEPTION 'Missing variant on order item';
        END IF;

        IF r.fulfillment_type = 'regular' THEN
            SELECT quantity_reserved INTO reserved_now
            FROM public.inventory WHERE variant_id = r.variant_id FOR UPDATE;

            IF NOT FOUND OR reserved_now < r.qty THEN
                RAISE EXCEPTION 'Reservation accounting invariant failed';
            END IF;

            UPDATE public.inventory
            SET quantity_available = quantity_available - r.qty,
                quantity_reserved = quantity_reserved - r.qty,
                updated_at = now()
            WHERE variant_id = r.variant_id;
        END IF;
    END LOOP;

    UPDATE public.orders SET status = 'confirmed', updated_at = now() WHERE id = p_order_id;
END;
$$;

-- 3. Release expired reservations: set status = 'expired' and release reservation once
CREATE OR REPLACE FUNCTION public.release_expired_reservations()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off AS $$
DECLARE
    o record;
    r record;
    reserved_now int;
    released_count int := 0;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Trusted backend required' USING ERRCODE='42501';
    END IF;

    FOR o IN
        SELECT id FROM public.orders
        WHERE status = 'pending_whatsapp' AND reservation_expires_at <= now() AND reservation_released_at IS NULL
        ORDER BY id FOR UPDATE SKIP LOCKED
    LOOP
        FOR r IN
            SELECT variant_id, fulfillment_type, sum(quantity)::int qty
            FROM public.order_items WHERE order_id = o.id
            GROUP BY variant_id, fulfillment_type ORDER BY variant_id
        LOOP
            IF r.variant_id IS NULL THEN
                CONTINUE;
            END IF;

            IF r.fulfillment_type = 'preorder' THEN
                UPDATE public.product_variants
                SET preorder_reserved = GREATEST(0, preorder_reserved - r.qty)
                WHERE id = r.variant_id;
            ELSE
                SELECT quantity_reserved INTO reserved_now
                FROM public.inventory WHERE variant_id = r.variant_id FOR UPDATE;

                IF NOT FOUND OR reserved_now < r.qty THEN
                    RAISE EXCEPTION 'Reservation accounting invariant failed for order % variant %', o.id, r.variant_id;
                END IF;

                UPDATE public.inventory
                SET quantity_reserved = quantity_reserved - r.qty, updated_at = now()
                WHERE variant_id = r.variant_id;
            END IF;
        END LOOP;

        UPDATE public.orders
        SET status = 'expired', reservation_released_at = now(),
            admin_notes = concat_ws(E'\n', nullif(admin_notes, ''), 'Reservation expired automatically after 120 hours.'),
            updated_at = now()
        WHERE id = o.id;

        released_count := released_count + 1;
    END LOOP;

    RETURN released_count;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) TO service_role;

-- 4. Variant-specific Restock Alerts table
CREATE TABLE IF NOT EXISTS public.restock_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    variant_id UUID NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
    email TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    notified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_restock_alert_profile_variant UNIQUE (profile_id, variant_id)
);

CREATE INDEX IF NOT EXISTS idx_restock_alerts_variant_active ON public.restock_alerts(variant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_restock_alerts_profile ON public.restock_alerts(profile_id, is_active);

ALTER TABLE public.restock_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS restock_alerts_self ON public.restock_alerts;
CREATE POLICY restock_alerts_self ON public.restock_alerts
    FOR ALL TO authenticated
    USING (profile_id = auth.uid())
    WITH CHECK (profile_id = auth.uid());

-- 5. Storefront Form Submissions table (Contact, Returns, Newsletter, Careers, Athlete)
CREATE TABLE IF NOT EXISTS public.form_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    form_type TEXT NOT NULL CHECK (form_type IN ('contact', 'returns', 'newsletter', 'careers', 'athlete')),
    name TEXT,
    email TEXT,
    phone TEXT,
    subject TEXT,
    message TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_form_submissions_type_created ON public.form_submissions(form_type, created_at DESC);

ALTER TABLE public.form_submissions ENABLE ROW LEVEL SECURITY;

COMMIT;
