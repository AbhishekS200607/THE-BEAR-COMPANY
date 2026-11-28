import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { optionalAuth, requireAuth, requireAdmin } from '../middleware/auth.js';
import { requirePermission, PERMISSIONS } from '../middleware/rbac.js';
import { sensitiveRateLimiter } from '../middleware/rateLimiter.js';
import {
  handleCreateOrder,
  handleTrackOrder,
  handleConfirmOrder,
  handleCancelOrder,
  handleValidateCoupon,
  handleRequestCancellation,
} from '../controllers/orderController.js';

const router = Router();

const createOrderSchema = {
  body: z.object({
    items: z.array(
      z.object({
        variant_id: z.string().uuid('Invalid variant ID format'),
        quantity: z.number().int().min(1, 'Quantity must be at least 1').max(10, 'Maximum 10 units per item'),
      })
    ).min(1, 'Order must contain at least 1 item').max(25, 'Maximum 25 items per order'),
    customerName: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    customerEmail: z.string().trim().email('Invalid email address').or(z.literal('')).optional().nullable().transform((v) => v || null),
    customerPhone: z.string().trim().regex(/^[0-9]{10}$/, 'Must be a 10-digit mobile number'),
    deliveryLine1: z.string().trim().min(5, 'Address line 1 must be at least 5 characters').max(200),
    deliveryLine2: z.string().trim().max(200).optional().nullable(),
    deliveryCity: z.string().trim().min(2, 'City must be at least 2 characters').max(100),
    deliveryState: z.string().trim().min(2, 'State must be at least 2 characters').max(100),
    deliveryPincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Must be a valid 6-digit Indian PIN code'),
    idempotencyKey: z.string().min(8, 'Idempotency key required').optional(),
    couponCode: z.string().trim().optional().nullable(),
  }),
};

const trackOrderSchema = {
  query: z.object({
    orderNumber: z.string().trim().min(5, 'Order number required'),
    phone: z.string().trim().min(10, 'Phone number required'),
  }),
};

const validateCouponSchema = {
  body: z.object({
    code: z.string().trim().min(2, 'Coupon code required'),
    cartTotal: z.number().positive('Cart total must be positive'),
  }),
};

// POST /api/v1/orders/validate-coupon - Server-side coupon verification
router.post('/validate-coupon', sensitiveRateLimiter, validate(validateCouponSchema), handleValidateCoupon);

// POST /api/v1/orders - Authenticated order creation with inventory reservation
router.post('/', sensitiveRateLimiter, requireAuth, validate(createOrderSchema), handleCreateOrder);

// GET /api/v1/orders/track - Protected guest order tracking
router.get('/track', sensitiveRateLimiter, validate(trackOrderSchema), handleTrackOrder);

// POST /api/v1/orders/:id/confirm - Admin only confirmation with ORDERS_WRITE permission
router.post('/:id/confirm', requireAdmin, requirePermission(PERMISSIONS.ORDERS_WRITE), handleConfirmOrder);

// POST /api/v1/orders/:id/cancel - Authenticated cancellation with ownership check (SEC-1 Fixed)
router.post('/:id/cancel', requireAuth, handleCancelOrder);

const requestCancellationSchema = {
  body: z.object({
    reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(200).optional(),
    notes: z.string().trim().max(500).optional().nullable(),
    guestToken: z.string().trim().min(10).max(200).optional(),
  }),
};

// POST /api/v1/orders/:id/request-cancellation - Customer requests cancellation via desk
router.post('/:id/request-cancellation', sensitiveRateLimiter, optionalAuth, validate(requestCancellationSchema), handleRequestCancellation);

export default router;
