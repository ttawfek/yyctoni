import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../lib/store.js';

const doc = (rev) => ({ version: 1, rev, updatedAt: 't', listings: [] });

test('empty store has no latest version', async () => {
  assert.equal(await createMemoryStore().readLatest(), null);
});

test('readLatest picks the highest rev numerically', async () => {
  const s = createMemoryStore();
  for (const rev of [1, 10, 2]) await s.writeVersion(doc(rev));
  assert.equal((await s.readLatest()).rev, 10);
});

test('pruneVersions keeps only the newest N', async () => {
  const s = createMemoryStore();
  for (const rev of [1, 2, 10]) await s.writeVersion(doc(rev));
  await s.pruneVersions(2);
  const revs = (await s._versionRevs()).sort((a, b) => a - b);
  assert.deepEqual(revs, [2, 10]);
});

test('photos can be stored, listed and deleted', async () => {
  const s = createMemoryStore();
  const url = await s.putPhoto('listings/abc/1.webp', new ArrayBuffer(3), 'image/webp');
  assert.ok(url.endsWith('/listings/abc/1.webp'));
  assert.ok(url.startsWith('https://memory.public.blob.vercel-storage.com/'));
  assert.deepEqual(await s.listPhotoUrls(), [url]);
  await s.deleteUrls([url]);
  assert.deepEqual(await s.listPhotoUrls(), []);
  await s.deleteUrls([]);
});

test('mirror round-trips and starts empty', async () => {
  const s = createMemoryStore();
  assert.equal(await s.readMirror(), null);
  await s.writeMirror({ updatedAt: 't', listings: [] });
  assert.deepEqual(await s.readMirror(), { updatedAt: 't', listings: [] });
});

// ---- Blob store with an injected fake SDK ----
import { createBlobStore } from '../lib/store.js';

function fakeSdk({ getReturnsNull = false } = {}) {
  const blobs = new Map();
  const host = 'https://store.public.blob.vercel-storage.com/';
  return {
    blobs,
    async put(pathname, body, opts) {
      if (blobs.has(pathname) && !opts.allowOverwrite) throw new Error('blob already exists');
      blobs.set(pathname, { body, uploadedAt: new Date() });
      return { url: host + pathname, pathname };
    },
    async list({ prefix }) {
      const found = [...blobs.entries()].filter(([p]) => p.startsWith(prefix))
        .map(([p, b]) => ({ url: host + p, pathname: p, uploadedAt: b.uploadedAt }));
      return { blobs: found, hasMore: false };
    },
    async get(pathname) {
      if (getReturnsNull || !blobs.has(pathname)) return null;
      return { stream: new Response(blobs.get(pathname).body).body };
    },
    async del(urls) {
      for (const u of [].concat(urls)) blobs.delete(u.slice(host.length));
    },
  };
}

test('blob version files live under an unguessable token-derived folder', async () => {
  const sdk = fakeSdk();
  const store = createBlobStore({ token: 'vercel_blob_rw_abc_secretpart', sdk });
  await store.writeVersion(doc(1));
  const [path] = [...sdk.blobs.keys()];
  assert.match(path, /^versions\/[0-9a-f]{32}\/listings-00000001\.json$/);
  const other = fakeSdk();
  await createBlobStore({ token: 'vercel_blob_rw_abc_different', sdk: other }).writeVersion(doc(1));
  assert.notEqual([...other.blobs.keys()][0], path);
  assert.equal((await store.readLatest()).rev, 1);
});

test('blob readLatest throws instead of returning null when a listed version cannot be read', async () => {
  const sdk = fakeSdk();
  const store = createBlobStore({ token: 'vercel_blob_rw_abc_secretpart', sdk });
  await store.writeVersion(doc(3));
  const broken = createBlobStore({ token: 'vercel_blob_rw_abc_secretpart', sdk: { ...sdk, get: async () => null } });
  await assert.rejects(() => broken.readLatest(), /could not be read/);
});

test('blob readLatest returns null only when no versions exist', async () => {
  const store = createBlobStore({ token: 'vercel_blob_rw_abc_secretpart', sdk: fakeSdk() });
  assert.equal(await store.readLatest(), null);
});
