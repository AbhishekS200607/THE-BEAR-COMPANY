import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin } from '../config/supabase.js';
import { validate } from '../middleware/validate.js';
import { sensitiveRateLimiter } from '../middleware/rateLimiter.js';
import { successResponse, errorResponse } from '../utils/response.js';

const router = Router();

const formSchema = {
  params: z.object({
    type: z.enum(['contact', 'returns', 'newsletter', 'careers', 'athlete']),
  }),
  body: z.object({
    name: z.string().trim().max(120).optional().nullable(),
    email: z.string().trim().email('Valid email address required').optional().nullable(),
    phone: z.string().trim().max(20).optional().nullable(),
    subject: z.string().trim().max(200).optional().nullable(),
    message: z.string().trim().max(4000).optional().nullable(),
    metadata: z.record(z.any()).optional(),
  }),
};

router.post('/:type', sensitiveRateLimiter, validate(formSchema), async (req, res, next) => {
  try {
    const { type } = req.params;
    const { name, email, phone, subject, message, metadata } = req.body;

    if (type === 'newsletter' && !email) {
      return errorResponse(res, 'Email address is required for newsletter signup.', 400);
    }
    if (type === 'contact' && (!name || !phone || !message)) {
      return errorResponse(res, 'Name, phone, and message are required.', 400);
    }

    const { data, error } = await supabaseAdmin
      .from('form_submissions')
      .insert({
        form_type: type,
        name: name || null,
        email: email ? email.toLowerCase() : null,
        phone: phone || null,
        subject: subject || null,
        message: message || null,
        metadata: metadata || {},
      })
      .select('id, form_type, created_at')
      .single();

    if (error) {
      return errorResponse(res, 'Submission service is currently unavailable. Please try again or reach us on WhatsApp.', 503);
    }

    return successResponse(res, data, 201, 'Submission received');
  } catch (err) {
    return next(err);
  }
});

export default router;
