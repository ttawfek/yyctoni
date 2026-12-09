import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  signSession, verifySession, passwordMatches, readCookie, sessionCookie, clearedCookie, isAdmin,
} from '../lib/auth.js';

const SECRET = 'test-secret';
const NOW = 1_800_000_000_000;

test('a freshly signed session verifies', () => {
  assert.equal(verifySession(signSession(SECRET, NOW), SECRET, NOW + 1000), true);
});

test('a session is rejected after it expires', () => {
  const token = signSession(SECRET, NOW, 60);
  assert.equal(verifySession(token, SECRET, NOW + 61_000), false);
});

test('a tampered signature is rejected', () => {
  const token = signSession(SECRET, NOW);
  const bad = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
  assert.equal(verifySession(bad, SECRET, NOW), false);
});

test('a tampered expiry is rejected', () => {
  const [exp, sig] = signSession(SECRET, NOW, 60).split('.');
  assert.equal(verifySession(`${Number(exp) + 999999}.${sig}`, SECRET, NOW), false);
});

test('a token signed with another secret is rejected', () => {
  assert.equal(verifySession(signSession('other', NOW), SECRET, NOW), false);
});

test('missing or garbage tokens are rejected', () => {
  assert.equal(verifySession(undefined, SECRET, NOW), false);
  assert.equal(verifySession('garbage', SECRET, NOW), false);
  assert.equal(verifySession('1.2.3', SECRET, NOW), false);
});

test('passwordMatches compares exactly and refuses an empty expected password', () => {
  assert.equal(passwordMatches('a', 'a'), true);
  assert.equal(passwordMatches('a', 'b'), false);
  assert.equal(passwordMatches('', ''), false);
  assert.equal(passwordMatches('x', undefined), false);
});

test('readCookie finds admin_session among several cookies', () => {
  const req = new Request('http://x/', { headers: { cookie: 'a=1; admin_session=abc.def; b=2' } });
  assert.equal(readCookie(req, 'admin_session'), 'abc.def');
  assert.equal(readCookie(req, 'missing'), undefined);
});

test('sessionCookie sets the secure attributes', () => {
  const c = sessionCookie('tok');
  assert.match(c, /^admin_session=tok;/);
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=604800']) assert.ok(c.includes(part), part);
  assert.ok(clearedCookie().includes('Max-Age=0'));
});

test('isAdmin checks the session cookie', () => {
  const env = { SESSION_SECRET: SECRET };
  const good = new Request('http://x/', { headers: { cookie: `admin_session=${signSession(SECRET, NOW)}` } });
  assert.equal(isAdmin(good, env, NOW), true);
  assert.equal(isAdmin(new Request('http://x/'), env, NOW), false);
  assert.equal(isAdmin(good, { SESSION_SECRET: '' }, NOW), false);
});
