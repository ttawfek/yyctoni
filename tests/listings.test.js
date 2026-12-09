import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateListings, publicDoc, referencedPhotos, SEED_DOC } from '../lib/listings.js';

const BLOB = 'https://abc123.public.blob.vercel-storage.com/listings/x/1.webp';
const base = () => ({
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Modern inner-city home', price: 849900, beds: 4, baths: 3.5, area: 'Altadore',
  status: 'Featured', description: '', mlsUrl: '', extra: '', photos: [BLOB], published: true,
});
const check = (patch) => validateListings([{ ...base(), ...patch }]);

test('seed listings are valid', () => {
  assert.equal(SEED_DOC.listings.length, 6);
  assert.equal(SEED_DOC.rev, 0);
  assert.equal(validateListings(SEED_DOC.listings).ok, true);
});

test('a complete listing is valid', () => {
  assert.deepEqual(check({}), { ok: true, listings: [base()] });
});

test('missing title is rejected with a readable message', () => {
  const r = check({ title: '  ' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.includes('Listing 1: title is required'), r.errors.join());
});

test('photo count must be 1 to 5', () => {
  assert.equal(check({ photos: [] }).ok, false);
  assert.equal(check({ photos: Array(6).fill(BLOB) }).ok, false);
  assert.equal(check({ photos: Array(5).fill(BLOB) }).ok, true);
});

test('status must be one of the allowed chips', () => {
  assert.equal(check({ status: 'Hot' }).ok, false);
  assert.equal(check({ status: '' }).ok, true);
});

test('mlsUrl must be empty or https', () => {
  assert.equal(check({ mlsUrl: 'javascript:alert(1)' }).ok, false);
  assert.equal(check({ mlsUrl: 'http://example.com' }).ok, false);
  assert.equal(check({ mlsUrl: 'https://www.realtor.ca/x' }).ok, true);
});

test('photo URLs must come from the blob store or unsplash', () => {
  assert.equal(check({ photos: ['http://evil.example/x.jpg'] }).ok, false);
  assert.equal(check({ photos: ['https://evil.example/x.jpg'] }).ok, false);
  assert.equal(check({ photos: ['https://images.unsplash.com/photo-1?w=1200'] }).ok, true);
});

test('unknown fields are rejected', () => {
  assert.equal(check({ foo: 1 }).ok, false);
});

test('price must be a whole number, not a string', () => {
  assert.equal(check({ price: '849,900' }).ok, false);
  assert.equal(check({ price: 10.5 }).ok, false);
  assert.equal(check({ price: -1 }).ok, false);
});

test('baths allow halves, beds must be whole', () => {
  assert.equal(check({ baths: 2.25 }).ok, false);
  assert.equal(check({ beds: 2.5 }).ok, false);
});

test('length caps are enforced', () => {
  assert.equal(check({ title: 'x'.repeat(81) }).ok, false);
  assert.equal(check({ description: 'x'.repeat(601) }).ok, false);
  assert.equal(check({ area: 'x'.repeat(61) }).ok, false);
  assert.equal(check({ extra: 'x'.repeat(61) }).ok, false);
});

test('id must be a UUID and unique', () => {
  assert.equal(check({ id: 'abc' }).ok, false);
  assert.equal(validateListings([base(), base()]).ok, false);
});

test('HTML in text fields is kept verbatim (escaping happens at render time)', () => {
  const evil = '<img src=x onerror=alert(1)>';
  assert.equal(check({ title: evil }).listings[0].title, evil);
});

test('input must be an array', () => {
  assert.equal(validateListings(null).ok, false);
  assert.equal(validateListings({}).ok, false);
});

test('publicDoc drops drafts and the published flag', () => {
  const doc = { version: 1, rev: 3, updatedAt: 't', listings: [base(), { ...base(), id: '22222222-2222-4222-8222-222222222222', published: false }] };
  const pub = publicDoc(doc);
  assert.equal(pub.listings.length, 1);
  assert.equal('published' in pub.listings[0], false);
  assert.equal(pub.updatedAt, 't');
});

test('referencedPhotos collects every photo URL', () => {
  const set = referencedPhotos([base(), { ...base(), photos: ['a', 'b'] }]);
  assert.deepEqual([...set].sort(), [BLOB, 'a', 'b'].sort());
});
