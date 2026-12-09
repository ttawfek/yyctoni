import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'admin_session';
const WEEK_SECONDS = 604800;

function hmac(value, secret) {
  return createHmac('sha256', secret).update(String(value)).digest('hex');
}

function safeEqual(a, b) {
  const da = createHash('sha256').update(String(a)).digest();
  const db = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(da, db);
}

export function signSession(secret, nowMs, ttlSec = WEEK_SECONDS) {
  const expiry = nowMs + ttlSec * 1000;
  return `${expiry}.${hmac(expiry, secret)}`;
}

export function verifySession(token, secret, nowMs) {
  if (!secret || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expiry, sig] = parts;
  if (!/^\d+$/.test(expiry)) return false;
  if (!safeEqual(sig, hmac(expiry, secret))) return false;
  return Number(expiry) > nowMs;
}

export function passwordMatches(input, expected) {
  if (!expected) return false;
  return safeEqual(input ?? '', expected);
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const pair of header.split(';')) {
    const i = pair.indexOf('=');
    if (i > 0 && pair.slice(0, i).trim() === name) return pair.slice(i + 1).trim();
  }
  return undefined;
}

export function sessionCookie(token) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${WEEK_SECONDS}`;
}

export function clearedCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}

export function isAdmin(request, env, nowMs) {
  return verifySession(readCookie(request, COOKIE_NAME), env.SESSION_SECRET, nowMs);
}
