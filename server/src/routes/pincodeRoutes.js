import { Router } from 'express';
import { lookupExactPincode, searchPincodes } from '../services/pincodeService.js';
import { successResponse, errorResponse } from '../utils/response.js';

const router = Router();

// GET /api/v1/pincodes/lookup?q=688561&district=...&state=...&limit=12
router.get('/lookup', (req, res, next) => {
  try {
    const { q = '', district = '', state = '', limit = '12' } = req.query;
    const data = searchPincodes({ q, district, state, limit });
    res.set('Cache-Control', 'public, max-age=300');
    return successResponse(res, data);
  } catch (err) {
    return next(err);
  }
});

// GET /api/v1/pincodes/:pincode
router.get('/:pincode', (req, res, next) => {
  try {
    const { pincode } = req.params;
    const data = lookupExactPincode(pincode);
    if (!data.validFormat) {
      return errorResponse(res, 'Please enter a valid 6-digit Indian PIN code.', 400);
    }
    res.set('Cache-Control', 'public, max-age=300');
    return successResponse(res, data);
  } catch (err) {
    return next(err);
  }
});

export default router;
