import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Start / completion codes are stored encrypted (AES-256-GCM). They cannot be hashed,
 * because the customer app has to show them.
 *
 * The key comes from BOOKING_OTP_SECRET, or from JWT_ACCESS_SECRET when that is not set.
 * After a key change, open codes can no longer be read and the customer asks for a new one.
 */
const PREFIX = 'v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export const MAX_OTP_RESENDS = 5;

function encryptionKey(): Buffer {
  const secret = process.env.BOOKING_OTP_SECRET || process.env.JWT_ACCESS_SECRET;
  if (!secret) {
    throw new Error('BOOKING_OTP_SECRET or JWT_ACCESS_SECRET must be configured');
  }
  return createHash('sha256').update(`booking-otp:${secret}`).digest();
}

export function encryptOtp(code: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  return [PREFIX, ...[iv, cipher.getAuthTag(), encrypted].map((b) => b.toString('base64url'))].join(
    ':',
  );
}

/** Returns the readable code. Codes saved before encryption was added are returned as they are. */
export function decryptOtp(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (!stored.startsWith(`${PREFIX}:`)) return stored;

  try {
    const [, iv, tag, encrypted] = stored.split(':');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

export function otpMatches(stored: string | null | undefined, entered: string | undefined) {
  const expected = Buffer.from(decryptOtp(stored) ?? '');
  const actual = Buffer.from(entered?.trim() ?? '');
  return (
    expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual)
  );
}

/**
 * A code works until the end of the day after the booked date (Indian time).
 * A code made later than that (late work, late payment, "Get new code") works for 24 hours.
 */
export function otpExpiresAt(scheduledDate: Date, now = new Date()): Date {
  const endOfNextDay = scheduledDate.getTime() + 2 * DAY_MS - IST_OFFSET_MS;
  return new Date(Math.max(endOfNextDay, now.getTime() + DAY_MS));
}

/** Codes without an expiry were made before expiry was added; they stay valid. */
export function isOtpExpired(expiresAt: Date | null | undefined): boolean {
  return !!expiresAt && new Date(expiresAt).getTime() <= Date.now();
}
