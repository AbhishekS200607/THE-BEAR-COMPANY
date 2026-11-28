-- Migration 012: Allow positive optional delivery charges on orders
-- Replaces the legacy CHECK (delivery_fee_paise = 0) constraint from 001_initial_schema.sql

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_delivery_fee_paise_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_delivery_fee_paise_check CHECK (delivery_fee_paise >= 0);
