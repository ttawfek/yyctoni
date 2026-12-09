import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice, metaLine, STATUSES } from '../js/listing-format.js';

test('formatPrice formats CAD with thousands separators', () => {
  assert.equal(formatPrice(849900), '$849,900');
  assert.equal(formatPrice(0), '$0');
  assert.equal(formatPrice(1249000), '$1,249,000');
});

test('metaLine joins beds, baths and area', () => {
  assert.equal(metaLine({ beds: 4, baths: 3.5, area: 'Altadore', extra: '' }), '4 bed · 3.5 bath · Altadore');
});

test('metaLine appends extra when present', () => {
  assert.equal(metaLine({ beds: 2, baths: 2, area: 'Beltline', extra: 'STR-friendly' }), '2 bed · 2 bath · Beltline · STR-friendly');
});

test('metaLine omits empty area', () => {
  assert.equal(metaLine({ beds: 1, baths: 1, area: '', extra: '' }), '1 bed · 1 bath');
});

test('STATUSES has the 7 allowed values with empty first', () => {
  assert.equal(STATUSES.length, 7);
  assert.equal(STATUSES[0], '');
  assert.ok(STATUSES.includes('Just listed'));
});
