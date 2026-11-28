import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { requireAdmin, requireSuperAdmin } from '../middleware/auth.js';
import { requirePermission, PERMISSIONS } from '../middleware/rbac.js';
import {
  handleGetAdminMe,
  handleGetDashboard,
  handleGetOrders,
  handleUpdateOrderStatus,
  handleDeleteOrder,
  handleGetInventory,
  handleUpdateInventory,
  handleBulkImportInventory,
  handleCreateProduct,
  handleUpdateProduct,
  handleUpdateSellingMode,
  handleBulkUpdateSellingMode,
  handleArchiveProduct,
  handleDeleteProduct,
  handleGetAdminProducts,
  handleGetCategories,
  handleCreateCategory,
  handleUpdateCategory,
  handleDeleteCategory,
  handleGetCustomers,
  handleUpdateCustomerNotes,
  handleGetDiscounts,
  handleCreateDiscount,
  handleUpdateDiscount,
  handleDeleteDiscount,
  handleGetPromotions,
  handleSavePromotions,
  handleGetHomepageHero,
  handleSaveHomepageHero,
  handleGetSettings,
  handleSaveSettings,
  handleGetStaff,
  handleInviteStaff,
  handleRevokeStaff,
  handleGetAuditLogs,
  handleGetNotifications,
  handleMarkNotificationsRead,
  handleUploadImage,
  handleGetAdminReviews,
  handleCreateAdminReview,
  handleUpdateAdminReview,
  handleDeleteAdminReview,
  handleSendAdminTestEmail,
} from '../controllers/adminController.js';
import {
  handleGetFulfillment,
  handleAssignStaff,
  handleBulkUpdateStatus,
  handleUpdateItemPacking,
  handleToggleUrgent,
  handleGetOrderTimeline,
  handlePrintBatchPackingSlips,
} from '../controllers/fulfillmentController.js';

const router = Router();

// All admin routes strictly require valid admin JWT authentication
router.use(requireAdmin);

// 0. Authenticated Admin Profile & Roles
router.get('/me', handleGetAdminMe);

const updateOrderStatusSchema = {
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    status: z.enum(['pending_whatsapp', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned']),
    carrierName: z.string().trim().optional().nullable(),
    trackingNumber: z.string().trim().optional().nullable(),
    trackingUrl: z.string().url().optional().nullable(),
    dispatchedAt: z.string().optional().nullable(),
    deliveryFee: z.number().min(0).optional().nullable(),
    adminNotes: z.string().trim().optional().nullable(),
  }),
};

const updateInventorySchema = {
  params: z.object({
    variantId: z.string().uuid(),
  }),
  body: z.object({
    quantityAvailable: z.number().int().min(0).optional(),
    lowStockThreshold: z.number().int().min(0).optional(),
  }),
};

const bulkImportInventorySchema = {
  body: z.object({
    items: z.array(z.object({
      sku: z.string().trim().min(1).optional(),
      variantId: z.string().uuid().optional(),
      quantityAvailable: z.number().int().min(0),
      lowStockThreshold: z.number().int().min(0).optional(),
    })).min(1, 'At least one inventory item is required'),
  }),
};

const createProductSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(150),
    mode: z.enum(['bear', 'sow']),
    category: z.string().trim().min(2).optional(),
    categoryName: z.string().trim().min(2).optional(),
    price: z.number().positive(),
    comparePrice: z.number().positive().optional().nullable(),
    compareAtPrice: z.number().positive().optional().nullable(),
    description: z.string().trim().min(5),
    fit: z.string().trim().optional().nullable(),
    fitDetails: z.string().trim().optional().nullable(),
    fit_details: z.string().trim().optional().nullable(),
    fabric: z.string().trim().optional().nullable(),
    fabricDetails: z.string().trim().optional().nullable(),
    fabric_details: z.string().trim().optional().nullable(),
    care: z.string().trim().optional().nullable(),
    careInstructions: z.string().trim().optional().nullable(),
    care_instructions: z.string().trim().optional().nullable(),
    delivery: z.string().trim().optional().nullable(),
    deliveryInfo: z.string().trim().optional().nullable(),
    delivery_info: z.string().trim().optional().nullable(),
    colours: z.array(z.string().trim()).optional(),
    sizes: z.array(z.string().trim()).optional(),
    images: z.array(z.string().trim()).optional(),
    skuBase: z.string().trim().optional(),
    isPublished: z.boolean().optional(),
    isActive: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
    isBestseller: z.boolean().optional(),
    isNew: z.boolean().optional(),
    initialStock: z.number().int().min(0).optional(),
    lowStockThreshold: z.number().int().min(0).optional(),
    sellingMode: z.enum(['regular', 'stockout', 'coming_soon', 'preorder']).optional(),
    comingSoonLaunchDate: z.string().optional().nullable(),
    preorderClosingDate: z.string().optional().nullable(),
    preorderDispatchWindow: z.string().trim().optional().nullable(),
  }),
};

const updateProductSchema = {
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    name: z.string().trim().min(2).max(150).optional(),
    category: z.string().trim().min(2).optional(),
    categoryName: z.string().trim().min(2).optional(),
    price: z.number().positive().optional(),
    comparePrice: z.number().positive().optional().nullable(),
    compareAtPrice: z.number().positive().optional().nullable(),
    description: z.string().trim().min(5).optional(),
    fit: z.string().trim().optional().nullable(),
    fitDetails: z.string().trim().optional().nullable(),
    fit_details: z.string().trim().optional().nullable(),
    fabric: z.string().trim().optional().nullable(),
    fabricDetails: z.string().trim().optional().nullable(),
    fabric_details: z.string().trim().optional().nullable(),
    care: z.string().trim().optional().nullable(),
    careInstructions: z.string().trim().optional().nullable(),
    care_instructions: z.string().trim().optional().nullable(),
    delivery: z.string().trim().optional().nullable(),
    deliveryInfo: z.string().trim().optional().nullable(),
    delivery_info: z.string().trim().optional().nullable(),
    mode: z.enum(['bear', 'sow']).optional(),
    images: z.array(z.string().trim()).optional(),
    isPublished: z.boolean().optional(),
    isActive: z.boolean().optional(),
    isFeatured: z.boolean().optional(),
    isBestseller: z.boolean().optional(),
    isNew: z.boolean().optional(),
    sellingMode: z.enum(['regular', 'stockout', 'coming_soon', 'preorder']).optional(),
    comingSoonLaunchDate: z.string().optional().nullable(),
    preorderClosingDate: z.string().optional().nullable(),
    preorderDispatchWindow: z.string().trim().optional().nullable(),
    variantSettings: z.array(z.object({
      variantId: z.string().uuid(),
      preorderEnabled: z.boolean().optional(),
      preorderLimit: z.number().int().min(0).nullable().optional(),
    })).optional(),
  }),
};

const createCategorySchema = {
  body: z.object({
    name: z.string().trim().min(2).max(100),
    mode: z.enum(['bear', 'sow']),
    slug: z.string().trim().min(2).max(100).optional(),
    displayOrder: z.number().int().min(0).optional(),
  }),
};

const updateCategorySchema = {
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    name: z.string().trim().min(2).max(100).optional(),
    mode: z.enum(['bear', 'sow']).optional(),
    slug: z.string().trim().min(2).max(100).optional(),
    displayOrder: z.number().int().min(0).optional(),
  }),
};

const updateCustomerNotesSchema = {
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    notes: z.string().trim().optional().default(''),
  }),
};

const createDiscountSchema = {
  body: z.object({
    code: z.string().trim().min(2).max(30),
    type: z.enum(['percentage', 'fixed']).default('percentage'),
    value: z.number().positive(),
    minOrder: z.number().min(0).optional(),
    min_order: z.number().min(0).optional(),
    usageLimit: z.number().int().min(1).optional(),
    usage_limit: z.number().int().min(1).optional(),
    isActive: z.boolean().optional(),
    is_active: z.boolean().optional(),
    expiresAt: z.string().optional(),
  }),
};

const updateDiscountSchema = {
  params: z.object({
    id: z.string(),
  }),
  body: z.object({
    isActive: z.boolean().optional(),
    is_active: z.boolean().optional(),
    value: z.number().positive().optional(),
    type: z.enum(['percentage', 'fixed']).optional(),
    minOrder: z.number().min(0).optional(),
    min_order: z.number().min(0).optional(),
    usageLimit: z.number().int().min(1).optional(),
    usage_limit: z.number().int().min(1).optional(),
  }),
};

// 1. Dashboard
router.get('/dashboard', requirePermission(PERMISSIONS.ANALYTICS_READ), handleGetDashboard);

// 2. Orders
router.get('/orders', requirePermission(PERMISSIONS.ORDERS_READ), handleGetOrders);
router.patch('/orders/:id/status', requirePermission(PERMISSIONS.ORDERS_WRITE), validate(updateOrderStatusSchema), handleUpdateOrderStatus);
router.delete('/orders/:id', requirePermission(PERMISSIONS.ORDERS_WRITE), handleDeleteOrder);

// 3. Inventory
router.get('/inventory', requirePermission(PERMISSIONS.INVENTORY_READ), handleGetInventory);
router.post('/inventory/import', requirePermission(PERMISSIONS.INVENTORY_WRITE), validate(bulkImportInventorySchema), handleBulkImportInventory);
router.patch('/inventory/:variantId', requirePermission(PERMISSIONS.INVENTORY_WRITE), validate(updateInventorySchema), handleUpdateInventory);

// 4. Products & Categories
router.get('/categories', requirePermission(PERMISSIONS.CATALOG_READ), handleGetCategories);
router.post('/categories', requirePermission(PERMISSIONS.CATALOG_WRITE), validate(createCategorySchema), handleCreateCategory);
router.patch('/categories/:id', requirePermission(PERMISSIONS.CATALOG_WRITE), validate(updateCategorySchema), handleUpdateCategory);
router.delete('/categories/:id', requirePermission(PERMISSIONS.CATALOG_WRITE), handleDeleteCategory);

router.get('/products', requirePermission(PERMISSIONS.CATALOG_READ), handleGetAdminProducts);
router.post('/products', requirePermission(PERMISSIONS.CATALOG_WRITE), validate(createProductSchema), handleCreateProduct);
router.patch('/products/:id', requirePermission(PERMISSIONS.CATALOG_WRITE), validate(updateProductSchema), handleUpdateProduct);
router.patch('/products/:id/selling-mode', requirePermission(PERMISSIONS.CATALOG_WRITE), handleUpdateSellingMode);
router.post('/products/bulk-selling-mode', requirePermission(PERMISSIONS.CATALOG_WRITE), handleBulkUpdateSellingMode);
router.post('/products/:id/archive', requirePermission(PERMISSIONS.CATALOG_WRITE), handleArchiveProduct);
router.delete('/products/:id', requirePermission(PERMISSIONS.CATALOG_WRITE), handleDeleteProduct);
router.post('/upload-image', requirePermission(PERMISSIONS.CATALOG_WRITE), handleUploadImage);

// 5. Customers
router.get('/customers', requirePermission(PERMISSIONS.CUSTOMERS_READ), handleGetCustomers);
router.patch('/customers/:id', requirePermission(PERMISSIONS.CUSTOMERS_WRITE), validate(updateCustomerNotesSchema), handleUpdateCustomerNotes);

// 6. Discounts & Coupons
router.get('/discounts', requirePermission(PERMISSIONS.MARKETING_READ), handleGetDiscounts);
router.post('/discounts', requirePermission(PERMISSIONS.MARKETING_WRITE), validate(createDiscountSchema), handleCreateDiscount);
router.patch('/discounts/:id', requirePermission(PERMISSIONS.MARKETING_WRITE), validate(updateDiscountSchema), handleUpdateDiscount);
router.delete('/discounts/:id', requirePermission(PERMISSIONS.MARKETING_WRITE), handleDeleteDiscount);

// 7. Promotions & Homepage Hero
router.get('/promotions', requirePermission(PERMISSIONS.MARKETING_READ), handleGetPromotions);
router.put('/promotions', requirePermission(PERMISSIONS.MARKETING_WRITE), handleSavePromotions);
router.patch('/promotions', requirePermission(PERMISSIONS.MARKETING_WRITE), handleSavePromotions);

router.get('/homepage-hero', requirePermission(PERMISSIONS.MARKETING_READ), handleGetHomepageHero);
router.put('/homepage-hero', requirePermission(PERMISSIONS.MARKETING_WRITE), handleSaveHomepageHero);
router.patch('/homepage-hero', requirePermission(PERMISSIONS.MARKETING_WRITE), handleSaveHomepageHero);

// 8. Settings (Super Admin Only)
router.get('/settings', requireSuperAdmin, handleGetSettings);
router.put('/settings', requireSuperAdmin, handleSaveSettings);
router.patch('/settings', requireSuperAdmin, handleSaveSettings);

// 9. Staff & Roles (Super Admin Only)
router.get('/staff', requireSuperAdmin, handleGetStaff);
router.post('/staff/invite', requireSuperAdmin, validate({
  body: z.object({
    email: z.string().email(),
    role: z.enum(['admin', 'super_admin']).default('admin'),
  }),
}), handleInviteStaff);
router.delete('/staff/:id', requireSuperAdmin, handleRevokeStaff);
router.get('/audit-logs', requireSuperAdmin, handleGetAuditLogs);

// 10. Notifications
router.get('/notifications', handleGetNotifications);
router.post('/notifications/mark-read', handleMarkNotificationsRead);

// 11. Reviews & Ratings Moderation
const createAdminReviewSchema = {
  body: z.object({
    productId: z.string().trim().min(1),
    productName: z.string().trim().optional(),
    author: z.string().trim().min(2),
    rating: z.number().int().min(1).max(5),
    fit: z.string().trim().optional(),
    title: z.string().trim().min(2),
    comment: z.string().trim().min(5),
    isVerified: z.boolean().optional(),
    isPublished: z.boolean().optional(),
  }),
};

const updateAdminReviewSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    author: z.string().trim().min(2).optional(),
    rating: z.number().int().min(1).max(5).optional(),
    fit: z.string().trim().optional(),
    title: z.string().trim().min(2).optional(),
    comment: z.string().trim().min(5).optional(),
    isVerified: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    productName: z.string().trim().optional(),
  }),
};

router.get('/reviews', requirePermission(PERMISSIONS.REVIEWS_READ), handleGetAdminReviews);
router.post('/reviews', requirePermission(PERMISSIONS.REVIEWS_MODERATE), validate(createAdminReviewSchema), handleCreateAdminReview);
router.patch('/reviews/:id', requirePermission(PERMISSIONS.REVIEWS_MODERATE), validate(updateAdminReviewSchema), handleUpdateAdminReview);
router.delete('/reviews/:id', requirePermission(PERMISSIONS.REVIEWS_MODERATE), handleDeleteAdminReview);

// 12. Transactional Email Diagnostic (Super-Admin only)
router.post('/email/test', requireSuperAdmin, handleSendAdminTestEmail);

// 13. Warehouse Fulfillment Centre Routes (Milestone 2)
router.get('/fulfillment', requirePermission(PERMISSIONS.ORDERS_READ), handleGetFulfillment);
router.patch('/fulfillment/assign', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handleAssignStaff);
router.patch('/fulfillment/bulk-status', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handleBulkUpdateStatus);
router.patch('/fulfillment/:id/packing-checklist', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handleUpdateItemPacking);
router.patch('/fulfillment/:id/urgent', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handleToggleUrgent);
router.get('/fulfillment/:id/timeline', requirePermission(PERMISSIONS.ORDERS_READ), handleGetOrderTimeline);
router.get('/fulfillment/packing-slips', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handlePrintBatchPackingSlips);
router.post('/fulfillment/packing-slips', requirePermission(PERMISSIONS.FULFILLMENT_MANAGE), handlePrintBatchPackingSlips);

export default router;
