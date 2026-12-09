import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlers } from '../lib/handlers.js';
import { createMemoryStore } from '../lib/store.js';
import { signSession } from '../lib/auth.js';
import { SEED_DOC } from '../lib/listings.js';

const NOW = 1_800_000_000_000;
const env = { ADMIN_PASSWORD: 'correct horse', SESSION_SECRET: 's3cret' };
const ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  let clock = NOW;
  const store = createMemoryStore({ now: () => clock });
  const delays = [];
  const h = createHandlers({ store, env, now: () => clock, delay: async (ms) => { delays.push(ms); } });
  return { h, store, delays, tick: (ms) => { clock += ms; } };
}

const cookie = `admin_session=${signSession(env.SESSION_SECRET, NOW)}`;
const req = (path, { method = 'GET', body, headers = {}, auth = false } = {}) =>
  new Request(`http://localhost${path}`, {
    method,
    body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
    headers: { ...(auth ? { cookie } : {}), ...headers },
  });
const listing = (patch = {}) => ({
  id: ID, title: 'Home', price: 500000, beds: 3, baths: 2, area: 'Bridgeland', status: '',
  description: '', mlsUrl: '', extra: '', photos: [SEED_DOC.listings[0].photos[0]], published: true, ...patch,
});
const put = (h, baseRev, listings) => h.putListings(req('/api/listings', { method: 'PUT', auth: true, body: { baseRev, listings } }));
const upload = (h, { id = ID, type = 'image/webp', size = 10 } = {}) =>
  h.upload(req(`/api/upload?listingId=${id}`, { method: 'POST', auth: true, body: new Uint8Array(size), headers: { 'content-type': type } }));

test('login wrong password returns 401 after delay', async () => {
  const { h, delays } = setup();
  const res = await h.login(req('/api/login', { method: 'POST', body: { password: 'nope' } }));
  assert.equal(res.status, 401);
  assert.deepEqual(delays, [1000]);
  assert.equal(res.headers.get('set-cookie'), null);
});

test('login right password sets admin_session cookie', async () => {
  const { h, delays } = setup();
  const res = await h.login(req('/api/login', { method: 'POST', body: { password: 'correct horse' } }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /^admin_session=\d+\.[0-9a-f]+; HttpOnly/);
  assert.deepEqual(delays, []);
});

test('login with malformed body returns 400', async () => {
  const { h } = setup();
  const res = await h.login(req('/api/login', { method: 'POST', body: 'not json' }));
  assert.equal(res.status, 400);
});

test('logout clears the cookie', async () => {
  const { h } = setup();
  const res = await h.logout(req('/api/logout', { method: 'POST' }));
  assert.match(res.headers.get('set-cookie'), /Max-Age=0/);
});

test('public get with empty store returns seed', async () => {
  const { h } = setup();
  const res = await h.getListings(req('/api/listings'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /s-maxage=60/);
  assert.equal((await res.json()).listings.length, 6);
});

test('public get hides drafts', async () => {
  const { h } = setup();
  const draft = listing({ id: '22222222-2222-4222-8222-222222222222', published: false });
  assert.equal((await put(h, 0, [listing(), draft])).status, 200);
  const body = await (await h.getListings(req('/api/listings'))).json();
  assert.deepEqual(body.listings.map((l) => l.id), [ID]);
});

test('admin get without cookie returns 401', async () => {
  const { h } = setup();
  assert.equal((await h.getListings(req('/api/listings?all=1'))).status, 401);
});

test('admin get returns seed doc with rev 0 and no-store', async () => {
  const { h } = setup();
  const res = await h.getListings(req('/api/listings?all=1', { auth: true }));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.rev, 0);
  assert.equal(body.listings.length, 6);
});

test('expired cookie is rejected', async () => {
  const { h, tick } = setup();
  tick(604800 * 1000 + 1);
  assert.equal((await h.getListings(req('/api/listings?all=1', { auth: true }))).status, 401);
});

test('put without cookie returns 401', async () => {
  const { h } = setup();
  const res = await h.putListings(req('/api/listings', { method: 'PUT', body: { baseRev: 0, listings: [listing()] } }));
  assert.equal(res.status, 401);
});

test('put invalid listing returns 400 with errors', async () => {
  const { h } = setup();
  const res = await put(h, 0, [listing({ title: '' })]);
  assert.equal(res.status, 400);
  assert.ok((await res.json()).errors.includes('Listing 1: title is required'));
});

test('put with stale baseRev returns 409', async () => {
  const { h } = setup();
  assert.equal((await put(h, 0, [listing()])).status, 200);
  const res = await put(h, 0, [listing({ title: 'Other tab' })]);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'stale', rev: 1 });
});

test('put valid bumps rev, updates mirror, prunes to 20', async () => {
  const { h, store } = setup();
  for (let rev = 0; rev < 22; rev++) {
    const res = await put(h, rev, [listing({ title: `v${rev + 1}` })]);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).rev, rev + 1);
  }
  assert.equal((await store.readMirror()).listings[0].title, 'v22');
  assert.equal((await store._versionRevs()).length, 20);
});

test('put deletes photos removed from a listing', async () => {
  const { h, store } = setup();
  const a = (await (await upload(h)).json()).url;
  const b = (await (await upload(h)).json()).url;
  assert.equal((await put(h, 0, [listing({ photos: [a, b] })])).status, 200);
  assert.equal((await put(h, 1, [listing({ photos: [a] })])).status, 200);
  assert.deepEqual(await store.listPhotoUrls(), [a]);
});

test('put keeps fresh unsaved uploads but sweeps abandoned ones after a day', async () => {
  const { h, store, tick } = setup();
  const fresh = (await (await upload(h)).json()).url;
  assert.equal((await put(h, 0, [listing()])).status, 200);
  assert.deepEqual(await store.listPhotoUrls(), [fresh], 'an upload from an edit still in progress survives');
  tick(25 * 3600 * 1000);
  const newCookie = `admin_session=${signSession(env.SESSION_SECRET, NOW + 25 * 3600 * 1000)}`;
  const res = await h.putListings(new Request('http://localhost/api/listings', {
    method: 'PUT', headers: { cookie: newCookie }, body: JSON.stringify({ baseRev: 1, listings: [listing()] }),
  }));
  assert.equal(res.status, 200);
  assert.deepEqual(await store.listPhotoUrls(), []);
});

test('upload rejects bad listingId, wrong type and oversize; accepts webp', async () => {
  const { h } = setup();
  assert.equal((await upload(h, { id: '../etc' })).status, 400);
  assert.equal((await upload(h, { type: 'image/gif' })).status, 415);
  assert.equal((await upload(h, { size: 5 * 1024 * 1024 })).status, 413);
  const ok = await upload(h);
  assert.equal(ok.status, 200);
  assert.match((await ok.json()).url, new RegExp(`/listings/${ID}/[0-9a-f-]{36}\\.webp$`));
});

test('upload without cookie returns 401', async () => {
  const { h } = setup();
  const res = await h.upload(req(`/api/upload?listingId=${ID}`, { method: 'POST', body: new Uint8Array(1), headers: { 'content-type': 'image/webp' } }));
  assert.equal(res.status, 401);
});

test('unreadable listing data blocks saves instead of falling back to the seed', async () => {
  const { h, store } = setup();
  assert.equal((await put(h, 0, [listing()])).status, 200);
  store.readLatest = async () => { throw new Error('Listing data could not be read'); };
  const writes = [];
  store.writeVersion = async (d) => { writes.push(d); };
  store.writeMirror = async (d) => { writes.push(d); };
  const res = await put(h, 0, [listing({ title: 'From seed' })]);
  assert.equal(res.status, 503);
  assert.deepEqual(writes, []);
  assert.equal((await h.getListings(req('/api/listings?all=1', { auth: true }))).status, 503);
});
