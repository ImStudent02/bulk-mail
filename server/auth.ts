import crypto from 'node:crypto';
import { Request } from 'express';

export const SESSION_COOKIE_NAME = 'bulkmail_session';
const SESSION_TTL_MS = 7 * 86_400_000;

export function createSessionToken(secret: string, nowMs = Date.now()): string {
  const payload = String(nowMs);
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  secret: string,
  nowMs = Date.now()
): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [issuedRaw, sigHex] = parts;
  const issuedMs = Number(issuedRaw);
  if (!Number.isFinite(issuedMs) || nowMs - issuedMs > SESSION_TTL_MS || issuedMs > nowMs + 60_000) {
    return false;
  }

  const expectedHex = crypto.createHmac('sha256', secret).update(issuedRaw).digest('hex');
  const actualBuf = Buffer.from(sigHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length === 0 || actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function extractSessionCookie(req: Request): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}
