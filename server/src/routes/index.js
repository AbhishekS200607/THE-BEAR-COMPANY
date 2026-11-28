import { Router } from 'express';
import productRoutes from './productRoutes.js';
import categoryRoutes from './categoryRoutes.js';
import orderRoutes from './orderRoutes.js';
import customerRoutes from './customerRoutes.js';
import adminRoutes from './adminRoutes.js';
import authRoutes from './authRoutes.js';
import reviewRoutes from './reviewRoutes.js';
import cronRoutes from './cronRoutes.js';
import pincodeRoutes from './pincodeRoutes.js';
import restockRoutes from './restockRoutes.js';
import formRoutes from './formRoutes.js';
import { fetchStoredPromotions, fetchStoredHomepageHero } from '../services/storePersistence.js';
import { successResponse } from '../utils/response.js';

const router = Router();

// Health check endpoint
router.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'bear-api',
  });
});

// Public promotions endpoint
router.get('/promotions', async (req, res, next) => {
  try {
    const promos = await fetchStoredPromotions();
    res.set('Cache-Control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600');
    return successResponse(res, promos);
  } catch (err) {
    return next(err);
  }
});

// Public homepage hero settings endpoint (no-store so Admin publishes apply immediately)
router.get('/homepage-hero', async (req, res, next) => {
  try {
    const hero = await fetchStoredHomepageHero();
    res.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
    return successResponse(res, hero);
  } catch (err) {
    return next(err);
  }
});

// Mount modules
router.use('/auth', authRoutes);
router.use('/products', productRoutes);
router.use('/categories', categoryRoutes);
router.use('/orders', orderRoutes);
router.use('/customer', customerRoutes);
router.use('/reviews', reviewRoutes);
router.use('/admin', adminRoutes);
router.use('/cron', cronRoutes);
router.use('/pincodes', pincodeRoutes);
router.use('/customer/restock-alerts', restockRoutes);
router.use('/forms', formRoutes);

export default router;

