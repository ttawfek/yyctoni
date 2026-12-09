import { randomUUID } from 'node:crypto';
import { passwordMatches, signSession, sessionCookie, clearedCookie, isAdmin } from './auth.js';
import { validateListings, publicDoc, referencedPhotos, SEED_DOC } from './listings.js';

const MAX_UPLOAD = 4 * 1024 * 1024;
const KEEP_VERSIONS = 20;
const ABANDONED_UPLOAD_MS = 24 * 3600 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };

const PUBLIC_CACHE = 's-maxage=60, stale-while-revalidate=300';

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

const unauthorized = () => json(401, { error: 'Please log in' });
const unavailable = (err) => {
  console.error(err);
  return json(503, { error: 'Listing data is temporarily unavailable. Nothing was changed — try again in a minute.' });
};

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export function createHandlers({ store, env, now = Date.now, delay = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const admin = (request) => isAdmin(request, env, now());
  const current = async () => (await store.readLatest()) ?? SEED_DOC;

  return {
    async login(request) {
      const body = await readJson(request);
      if (!body || typeof body.password !== 'string') return json(400, { error: 'Password required' });
      if (!passwordMatches(body.password, env.ADMIN_PASSWORD)) {
        await delay(1000);
        return json(401, { error: 'Wrong password' });
      }
      return json(200, { ok: true }, { 'set-cookie': sessionCookie(signSession(env.SESSION_SECRET, now())) });
    },

    async logout() {
      return json(200, { ok: true }, { 'set-cookie': clearedCookie() });
    },

    async getListings(request) {
      if (new URL(request.url).searchParams.has('all')) {
        if (!admin(request)) return unauthorized();
        try {
          return json(200, await current());
        } catch (err) {
          return unavailable(err);
        }
      }
      const mirror = (await store.readMirror()) ?? publicDoc(SEED_DOC);
      return json(200, mirror, { 'cache-control': PUBLIC_CACHE });
    },

    async putListings(request) {
      if (!admin(request)) return unauthorized();
      const body = await readJson(request);
      if (!body || !Number.isInteger(body.baseRev)) return json(400, { errors: ['Malformed request'] });

      const result = validateListings(body.listings, { extraPhotoOrigin: env.DEV_PHOTO_ORIGIN });
      if (!result.ok) return json(400, { errors: result.errors });

      let prev;
      try {
        prev = await current();
      } catch (err) {
        return unavailable(err);
      }
      if (body.baseRev !== prev.rev) return json(409, { error: 'stale', rev: prev.rev });

      const doc = { version: 1, rev: prev.rev + 1, updatedAt: new Date(now()).toISOString(), listings: result.listings };
      await store.writeVersion(doc);
      await store.writeMirror(publicDoc(doc));
      await store.pruneVersions(KEEP_VERSIONS);

      // Delete photos this save removed right away; sweep uploads that were never saved once they are a day old
      // (younger ones may belong to an edit still in progress).
      const keep = referencedPhotos(doc.listings);
      const removed = referencedPhotos(prev.listings);
      const orphans = (await store.listPhotos())
        .filter((p) => !keep.has(p.url) && (removed.has(p.url) || now() - p.uploadedAt > ABANDONED_UPLOAD_MS))
        .map((p) => p.url);
      await store.deleteUrls(orphans);

      return json(200, doc);
    },

    async upload(request) {
      if (!admin(request)) return unauthorized();
      const listingId = new URL(request.url).searchParams.get('listingId') || '';
      if (!UUID.test(listingId)) return json(400, { error: 'Bad listing id' });
      const type = (request.headers.get('content-type') || '').split(';')[0].trim();
      if (!EXT[type]) return json(415, { error: 'Use a JPEG, PNG or WebP image' });
      if (Number(request.headers.get('content-length')) > MAX_UPLOAD) return json(413, { error: 'Photo is too large' });
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_UPLOAD) return json(413, { error: 'Photo is too large' });
      if (body.byteLength === 0) return json(400, { error: 'Empty file' });
      const url = await store.putPhoto(`listings/${listingId}/${randomUUID()}.${EXT[type]}`, body, type);
      return json(200, { url });
    },
  };
}
