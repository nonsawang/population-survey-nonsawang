// Server-only HMAC-SHA256 webhook signature verifier for LINE Messaging API.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyLineSignature(rawBody, signature, channelSecret) {
  const secret = String(channelSecret || '');
  const sig = String(signature || '').trim();
  if (!secret || !sig) return false;
  const expected = createHmac('sha256', secret)
    .update(String(rawBody ?? ''), 'utf8')
    .digest('base64');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
