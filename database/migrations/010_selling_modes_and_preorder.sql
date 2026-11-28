-- ============================================================================
-- MIGRATION: 010_selling_modes_and_preorder.sql
-- Description:
--   1. Adds selling_mode, coming_soon_launch_date, preorder_closing_date, and
--      preorder_dispatch_window to public.products (safe default: 'regular').
--   2. Adds per-variant preorder_enabled, preorder_limit, and preorder_reserved
--      to public.product_variants (kept strictly separate from physical inventory).
--   3. Adds order_type to public.orders and fulfillment_type to public.order_items.
--   4. Updates create_order_with_reservation, confirm_order_inventory,
--      cancel_pending_order, and release_expired_reservations to enforce selling
--      modes, atomic preorder capacity, and idempotency.
-- ============================================================================

BEGIN;

-- 1. Products selling mode & schedule fields
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS selling_mode TEXT NOT NULL DEFAULT 'regular'
    CHECK (selling_mode IN ('regular', 'stockout', 'coming_soon', 'preorder')),
  ADD COLUMN IF NOT EXISTS coming_soon_launch_date DATE NULL,
  ADD COLUMN IF NOT EXISTS preorder_closing_date DATE NULL,
  ADD COLUMN IF NOT EXISTS preorder_dispatch_window TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_products_selling_mode
  ON public.products(selling_mode, is_active);

-- 2. Variant-level preorder eligibility & capacity (separate from physical stock)
ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS preorder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS preorder_limit INTEGER NULL CHECK (preorder_limit IS NULL OR preorder_limit >= 0),
  ADD COLUMN IF NOT EXISTS preorder_reserved INTEGER NOT NULL DEFAULT 0 CHECK (preorder_reserved >= 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_variant_preorder_limit'
  ) THEN
    ALTER TABLE public.product_variants
      ADD CONSTRAINT chk_variant_preorder_limit
      CHECK (preorder_limit IS NULL OR preorder_reserved <= preorder_limit);
  END IF;
END $$;

-- 3. Order & order_item fulfillment type persistence
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'regular'
    CHECK (order_type IN ('regular', 'preorder'));

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS fulfillment_type TEXT NOT NULL DEFAULT 'regular'
    CHECK (fulfillment_type IN ('regular', 'preorder'));

-- 4. Updated atomic order creation RPC supporting Regular Sale + Preorder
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
    p_expiry_minutes INT DEFAULT 120,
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

    IF p_expiry_minutes < 10 OR p_expiry_minutes > 240 THEN
        RAISE EXCEPTION 'Expiry duration must be between 10 and 240 minutes.';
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

-- 5. Confirm order inventory (skips physical stock deduction for preorder items)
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
    WHERE id = p_order_id AND status = 'pending_whatsapp'
      AND reservation_expires_at > now() AND reservation_released_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order cannot be confirmed';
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

-- 6. Cancel pending order (releases physical stock OR preorder capacity)
CREATE OR REPLACE FUNCTION public.cancel_pending_order(p_order_id UUID, p_reason TEXT DEFAULT 'Cancelled')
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
    WHERE id = p_order_id AND status = 'pending_whatsapp' AND reservation_released_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order cannot be cancelled';
    END IF;

    FOR r IN
        SELECT variant_id, fulfillment_type, sum(quantity)::int qty
        FROM public.order_items WHERE order_id = p_order_id
        GROUP BY variant_id, fulfillment_type ORDER BY variant_id
    LOOP
        IF r.fulfillment_type = 'preorder' THEN
            UPDATE public.product_variants
            SET preorder_reserved = GREATEST(0, preorder_reserved - r.qty)
            WHERE id = r.variant_id;
        ELSE
            SELECT quantity_reserved INTO reserved_now
            FROM public.inventory WHERE variant_id = r.variant_id FOR UPDATE;

            IF NOT FOUND OR reserved_now < r.qty THEN
                RAISE EXCEPTION 'Reservation accounting invariant failed';
            END IF;

            UPDATE public.inventory
            SET quantity_reserved = quantity_reserved - r.qty, updated_at = now()
            WHERE variant_id = r.variant_id;
        END IF;
    END LOOP;

    UPDATE public.orders
    SET status = 'cancelled', reservation_released_at = now(),
        admin_notes = concat_ws(E'\n', nullif(admin_notes, ''), left(coalesce(p_reason, 'Cancelled'), 500)),
        updated_at = now()
    WHERE id = p_order_id;
END;
$$;

-- 7. Release expired reservations (releases physical stock OR preorder capacity)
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
            IF r.fulfillment_type = 'preorder' THEN
                UPDATE public.product_variants
                SET preorder_reserved = GREATEST(0, preorder_reserved - r.qty)
                WHERE id = r.variant_id;
            ELSE
                SELECT quantity_reserved INTO reserved_now
                FROM public.inventory WHERE variant_id = r.variant_id FOR UPDATE;

                IF NOT FOUND OR reserved_now < r.qty THEN
                    RAISE EXCEPTION 'Reservation accounting invariant failed';
                END IF;

                UPDATE public.inventory
                SET quantity_reserved = quantity_reserved - r.qty, updated_at = now()
                WHERE variant_id = r.variant_id;
            END IF;
        END LOOP;

        UPDATE public.orders
        SET status = 'cancelled', reservation_released_at = now(),
            admin_notes = concat_ws(E'\n', nullif(admin_notes, ''), 'Reservation expired automatically.'),
            updated_at = now()
        WHERE id = o.id;

        released_count := released_count + 1;
    END LOOP;

    RETURN released_count;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) TO service_role;

COMMIT;
