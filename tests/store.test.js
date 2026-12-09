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
