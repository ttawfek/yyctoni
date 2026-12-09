// Storage interface used by the API handlers. Two implementations with the same shape:
// createBlobStore (Vercel Blob, production) and createMemoryStore (tests + local dev).
import { createHmac } from 'node:crypto';
import * as blobSdk from '@vercel/blob';

const MIRROR = 'data/listings.json';
const VERSIONS = 'versions/';
const PHOTOS = 'listings/';

export const versionPath = (rev, dir = '') => `${VERSIONS}${dir ? `${dir}/` : ''}listings-${String(rev).padStart(8, '0')}.json`;
const revOf = (pathname) => Number(/listings-(\d+)\.json$/.exec(pathname)[1]);

export function createBlobStore({ token, sdk = blobSdk }) {
  const { put, del, list, get } = sdk;
  const opts = { token };
  // Version files contain drafts. The store's hostname is public (photo URLs), so their folder name is
  // derived from the secret token to make them unguessable; list() needs the token anyway.
  const versionDir = createHmac('sha256', String(token)).update('listing-versions').digest('hex').slice(0, 32);
  const versionPrefix = `${VERSIONS}${versionDir}/`;

  async function listAll(prefix) {
    const blobs = [];
    let cursor;
    do {
      const page = await list({ ...opts, prefix, cursor });
      blobs.push(...page.blobs);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return blobs;
  }

  async function readJson(pathname, useCache) {
    const res = await get(pathname, { ...opts, access: 'public', useCache });
    return res ? new Response(res.stream).json() : null;
  }

  const putJson = (pathname, data, extra = {}) =>
    put(pathname, JSON.stringify(data), {
      ...opts, access: 'public', addRandomSuffix: false, contentType: 'application/json', ...extra,
    });

  return {
    async readLatest() {
      const versions = await listAll(versionPrefix);
      if (!versions.length) return null;
      const latest = versions.reduce((a, b) => (revOf(b.pathname) > revOf(a.pathname) ? b : a));
      const doc = await readJson(latest.pathname, false);
      // Never fall back to the seed when versions exist: saving on top of it would wipe real data.
      if (!doc) throw new Error(`Listing data ${latest.pathname} could not be read`);
      return doc;
    },
    async writeVersion(doc) {
      await putJson(versionPath(doc.rev, versionDir), doc);
    },
    async pruneVersions(keep = 20) {
      const versions = (await listAll(versionPrefix)).sort((a, b) => revOf(b.pathname) - revOf(a.pathname));
      const old = versions.slice(keep).map((b) => b.url);
      if (old.length) await del(old, opts);
    },
    readMirror: () => readJson(MIRROR, true),
    async writeMirror(publicDoc) {
      await putJson(MIRROR, publicDoc, { allowOverwrite: true, cacheControlMaxAge: 60 });
    },
    async putPhoto(pathname, body, contentType) {
      const blob = await put(pathname, body, { ...opts, access: 'public', addRandomSuffix: false, contentType });
      return blob.url;
    },
    listPhotoUrls: async () => (await listAll(PHOTOS)).map((b) => b.url),
    listPhotos: async () => (await listAll(PHOTOS)).map((b) => ({ url: b.url, uploadedAt: new Date(b.uploadedAt).getTime() })),
    async deleteUrls(urls) {
      if (urls.length) await del(urls, opts);
    },
  };
}

export function createMemoryStore({ now = Date.now, baseUrl = 'https://memory.public.blob.vercel-storage.com/' } = {}) {
  const files = new Map(); // pathname -> { body, contentType, uploadedAt }
  const HOST = baseUrl;
  const clone = (v) => structuredClone(v);
  const versionPaths = () => [...files.keys()].filter((p) => p.startsWith(VERSIONS));

  return {
    async readLatest() {
      const paths = versionPaths();
      if (!paths.length) return null;
      const latest = paths.reduce((a, b) => (revOf(b) > revOf(a) ? b : a));
      return clone(files.get(latest).body);
    },
    async writeVersion(doc) {
      files.set(versionPath(doc.rev), { body: clone(doc) });
    },
    async pruneVersions(keep = 20) {
      versionPaths().sort((a, b) => revOf(b) - revOf(a)).slice(keep).forEach((p) => files.delete(p));
    },
    readMirror: async () => (files.has(MIRROR) ? clone(files.get(MIRROR).body) : null),
    async writeMirror(publicDoc) {
      files.set(MIRROR, { body: clone(publicDoc) });
    },
    async putPhoto(pathname, body, contentType) {
      files.set(pathname, { body, contentType, uploadedAt: now() });
      return HOST + pathname;
    },
    listPhotoUrls: async () => [...files.keys()].filter((p) => p.startsWith(PHOTOS)).map((p) => HOST + p),
    listPhotos: async () => [...files.entries()]
      .filter(([p]) => p.startsWith(PHOTOS))
      .map(([p, f]) => ({ url: HOST + p, uploadedAt: f.uploadedAt })),
    async deleteUrls(urls) {
      for (const u of urls) if (u.startsWith(HOST)) files.delete(u.slice(HOST.length));
    },
    // Local dev server serves uploaded photos from memory.
    readPhoto: (pathname) => files.get(pathname),
    // Test helper.
    _versionRevs: async () => versionPaths().map(revOf),
  };
}
