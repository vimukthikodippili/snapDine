import { createHmac, timingSafeEqual } from 'crypto';

const DAY = 86_400_000;
export const RECEIPT_LINK_DAYS = 90;

// A receipt link must outlive the guest's table session (emails get opened
// days later) but must not be guessable. Token = base64url("id.expiry") +
// "." + HMAC-SHA256 — stateless, revocable by rotating the secret.

export function signReceiptToken(
  paymentId: string,
  secret: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    `${paymentId}.${now + RECEIPT_LINK_DAYS * DAY}`,
  ).toString('base64url');
  const sig = createHmac('sha256', `receipt:${secret}`)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

/** The payment id, or null when the token is malformed, tampered or expired. */
export function verifyReceiptToken(
  token: string,
  secret: string,
  now = Date.now(),
): string | null {
  const [payload, sig] = String(token ?? '').split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', `receipt:${secret}`)
    .update(payload)
    .digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  const [paymentId, expiry] = Buffer.from(payload, 'base64url')
    .toString()
    .split('.');
  if (!paymentId || !Number(expiry) || Number(expiry) < now) return null;
  return paymentId;
}
