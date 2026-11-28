import crypto from 'crypto';
import { env } from '../config/env.js';

/**
 * Encrypts temporary signup password using AES-256-GCM with server secret.
 * Plaintext passwords are NEVER stored in the database.
 */
export function encryptPassword(password) {
  const secret = env.OTP_PEPPER || env.JWT_SECRET || 'bear-secret-staging-key-minimum-32chars!';
  const key = crypto.createHash('sha256').update(secret).digest(); // 32-byte key
  const iv = crypto.randomBytes(12); // 96-bit IV
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  let ciphertext = cipher.update(password, 'utf8', 'hex');
  ciphertext += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');

  return {
    ciphertext,
    iv: iv.toString('hex'),
    tag,
  };
}

/**
 * Decrypts temporary signup password using AES-256-GCM.
 */
export function decryptPassword({ ciphertext, iv, tag }) {
  const secret = env.OTP_PEPPER || env.JWT_SECRET || 'bear-secret-staging-key-minimum-32chars!';
  const key = crypto.createHash('sha256').update(secret).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));

  let password = decipher.update(ciphertext, 'hex', 'utf8');
  password += decipher.final('utf8');
  return password;
}

/**
 * Creates a deterministic SHA-256 hash fingerprint of an order's items and address.
 * Prevents idempotency key collision/hijacking with mismatched payloads.
 */
export function generateOrderFingerprint(items, deliveryDetails, couponCode = null) {
  const sortedItems = [...items]
    .sort((a, b) => a.variant_id.localeCompare(b.variant_id))
    .map((i) => `${i.variant_id}:${i.quantity}`)
    .join('|');

  const normalizedAddress = [
    deliveryDetails.fullName?.trim().toLowerCase(),
    deliveryDetails.mobile?.trim(),
    deliveryDetails.line1?.trim().toLowerCase(),
    deliveryDetails.pincode?.trim(),
    couponCode ? String(couponCode).trim().toUpperCase() : '',
  ].join('|');

  return crypto
    .createHash('sha256')
    .update(`${sortedItems}##${normalizedAddress}`)
    .digest('hex');
}

function getGuestTokenSecret() {
  return env.OTP_PEPPER || env.SUPABASE_SERVICE_ROLE_KEY || env.JWT_SECRET || 'bear-guest-order-token-dev-secret';
}

/**
 * Generates an expiring, order-specific HMAC-SHA256 token for guest order actions (e.g. cancellation request).
 */
export function generateGuestOrderToken(orderId, orderNumber, ttlMs = 24 * 60 * 60 * 1000, purpose = 'action') {
  const exp = Date.now() + ttlMs;
  const payload = purpose === 'action' ? `${orderId}:${orderNumber}:${exp}` : `${purpose}:${orderId}:${orderNumber}:${exp}`;
  const sig = crypto.createHmac('sha256', getGuestTokenSecret()).update(payload).digest('hex');
  return `${exp}.${sig}`;
}

/**
 * Verifies an order-specific guest action token using constant-time comparison and checks expiry.
 */
export function verifyGuestOrderToken(token, orderId, orderNumber, purpose = 'action') {
  if (!token || typeof token !== 'string' || !orderId || !orderNumber) {
    return { valid: false, reason: 'missing' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'malformed' };

  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || Date.now() > exp) {
    return { valid: false, reason: 'expired' };
  }

  const expectedSig = crypto
    .createHmac('sha256', getGuestTokenSecret())
    .update(purpose === 'action' ? `${orderId}:${orderNumber}:${exp}` : `${purpose}:${orderId}:${orderNumber}:${exp}`)
    .digest('hex');

  const providedBuf = Buffer.from(parts[1], 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'invalid' };
  }

  return { valid: true };
}

