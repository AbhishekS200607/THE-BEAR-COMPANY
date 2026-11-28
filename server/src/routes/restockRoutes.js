import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  getCustomerRestockAlerts,
  subscribeRestockAlert,
  unsubscribeRestockAlert,
} from '../services/restockAlertService.js';
import { successResponse } from '../utils/response.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const alerts = await getCustomerRestockAlerts(req.user.id);
    return successResponse(res, alerts);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  validate({
    body: z.object({
      variantId: z.string().uuid('Valid variantId required'),
    }),
  }),
  async (req, res, next) => {
    try {
      const alert = await subscribeRestockAlert({
        profileId: req.user.id,
        email: req.user.email || null,
        variantId: req.body.variantId,
      });
      return successResponse(res, alert, 201, 'Restock notification enabled');
    } catch (err) {
      return next(err);
    }
  }
);

router.delete(
  '/:variantId',
  validate({
    params: z.object({
      variantId: z.string().uuid('Valid variantId required'),
    }),
  }),
  async (req, res, next) => {
    try {
      const result = await unsubscribeRestockAlert({
        profileId: req.user.id,
        variantId: req.params.variantId,
      });
      return successResponse(res, result, 200, 'Restock notification turned off');
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
