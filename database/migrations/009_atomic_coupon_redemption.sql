-- ============================================================================
-- MIGRATION: 009_atomic_coupon_redemption.sql
-- Description:
--   1. Adds coupon_code column to public.orders
--   2. Creates public.coupon_redemptions with UNIQUE (order_id) constraint
--   3. Updates create_order_with_reservation to validate, lock, and redeem
--      coupons atomically inside the same database transaction as stock reservation
-- ============================================================================

BEGIN;

-- 1. Add coupon_code to orders
ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS coupon_code TEXT;

-- 2. Create coupon_redemptions table (one redemption per order enforced by UNIQUE constraint)
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
    order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
    coupon_code TEXT NOT NULL,
    discount_paise BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_id ON public.coupon_redemptions(coupon_id);

ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin manage coupon redemptions" ON public.coupon_redemptions;
CREATE POLICY "Admin manage coupon redemptions"
    ON public.coupon_redemptions
    FOR ALL
    TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- 3. Update create_order_with_reservation to handle coupon validation & redemption atomically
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
    v_is_active BOOLEAN;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Trusted backend required' USING ERRCODE='42501';
    END IF;

    -- Concurrency Idempotency & Fingerprint Collision Protection
    SELECT id, fingerprint INTO v_order_id, v_existing_fp
    FROM public.orders WHERE idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing_fp <> p_fingerprint THEN
            RAISE EXCEPTION 'Idempotency conflict: Fingerprint mismatch for key %', p_idempotency_key;
        END IF;
        RETURN v_order_id;
    END IF;

    -- Validations
    IF p_expiry_minutes < 10 OR p_expiry_minutes > 240 THEN
        RAISE EXCEPTION 'Expiry duration must be between 10 and 240 minutes.';
    END IF;

    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 25 THEN
        RAISE EXCEPTION 'Item count must be between 1 and 25.';
    END IF;

    -- Calculate Subtotal Authoritatively from DB
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        SELECT COALESCE(v.price_override_paise, p.price_paise) AS unit_price
        INTO v_variant
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Product variant % does not exist', v_item.variant_id;
        END IF;

        v_calculated_subtotal := v_calculated_subtotal + (v_variant.unit_price * v_item.quantity);
    END LOOP;

    -- Atomic Coupon Lock, Eligibility Check & Discount Calculation (inside same transaction)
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

    -- Insert Order Record with authoritative subtotal, discount, total, and coupon_code
    INSERT INTO public.orders (
        order_number, idempotency_key, fingerprint, profile_id,
        customer_name, customer_email, customer_phone, delivery_line1, delivery_line2,
        delivery_city, delivery_state, delivery_pincode,
        subtotal_paise, discount_paise, delivery_fee_paise, total_paise,
        coupon_code, reservation_expires_at
    ) VALUES (
        p_order_number, p_idempotency_key, p_fingerprint, p_profile_id,
        trim(p_customer_name), lower(trim(nullif(p_customer_email, ''))), trim(p_customer_phone), trim(p_delivery_line1), p_delivery_line2,
        trim(p_delivery_city), trim(p_delivery_state), trim(p_delivery_pincode),
        v_calculated_subtotal, v_discount_paise, 0, v_total_paise,
        v_applied_coupon_code, now() + (p_expiry_minutes || ' minutes')::INTERVAL
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_order_id;

    -- Concurrent replay of the exact same idempotency_key: return existing order without re-reserving or re-redeeming
    IF v_order_id IS NULL THEN
        SELECT id, fingerprint INTO v_order_id, v_existing_fp
        FROM public.orders WHERE idempotency_key = p_idempotency_key;
        IF v_existing_fp <> p_fingerprint THEN
            RAISE EXCEPTION 'Idempotency conflict: Fingerprint mismatch for key %', p_idempotency_key;
        END IF;
        RETURN v_order_id;
    END IF;

    -- Record single coupon redemption and increment usage_count atomically
    IF v_applied_coupon_code IS NOT NULL THEN
        INSERT INTO public.coupon_redemptions (coupon_id, order_id, coupon_code, discount_paise)
        VALUES (v_coupon.id, v_order_id, v_applied_coupon_code, v_discount_paise);

        UPDATE public.coupons
        SET usage_count = usage_count + 1,
            updated_at = now()
        WHERE id = v_coupon.id;
    END IF;

    -- Insert Order Items
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, (x->>'quantity')::INT AS quantity
        FROM jsonb_array_elements(p_items) AS x
    LOOP
        SELECT v.sku, v.colour_name, v.size, p.name AS product_name,
               COALESCE(v.price_override_paise, p.price_paise) AS unit_price
        INTO v_variant
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id;

        INSERT INTO public.order_items (
            order_id, variant_id, product_name, sku, colour_name, size,
            quantity, unit_price_paise, total_price_paise
        ) VALUES (
            v_order_id, v_item.variant_id, v_variant.product_name, v_variant.sku,
            v_variant.colour_name, v_variant.size, v_item.quantity,
            v_variant.unit_price, v_variant.unit_price * v_item.quantity
        );
    END LOOP;

    -- Lock and Reserve Inventory (Strict Ascending UUID order)
    FOR v_item IN
        SELECT (x->>'variant_id')::UUID AS variant_id, SUM((x->>'quantity')::INT) AS quantity
        FROM jsonb_array_elements(p_items) AS x
        GROUP BY (x->>'variant_id')::UUID
        ORDER BY (x->>'variant_id')::UUID ASC
    LOOP
        SELECT p.is_active INTO v_is_active
        FROM public.product_variants v
        JOIN public.products p ON p.id = v.product_id
        WHERE v.id = v_item.variant_id;

        IF NOT v_is_active THEN
            RAISE EXCEPTION 'Item variant % belongs to an inactive product', v_item.variant_id;
        END IF;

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
    END LOOP;

    RETURN v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_reservation(TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, INT, TEXT, TEXT) TO service_role;

COMMIT;
