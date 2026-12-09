import { STATUSES } from '../js/listing-format.js';

const KEYS = ['id', 'title', 'price', 'beds', 'baths', 'area', 'status', 'description', 'mlsUrl', 'extra', 'photos', 'published'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEXT_CAPS = { area: 60, description: 600, extra: 60 };

function httpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

export function isAllowedPhotoUrl(value, extraPhotoOrigin = '') {
  if (extraPhotoOrigin && typeof value === 'string' && value.startsWith(extraPhotoOrigin)) return true; // local dev only
  const u = typeof value === 'string' && httpsUrl(value);
  return !!u && (u.hostname.endsWith('.public.blob.vercel-storage.com') || u.hostname === 'images.unsplash.com');
}

function checkListing(l, n, errors, extraPhotoOrigin) {
  const err = (msg) => errors.push(`Listing ${n}: ${msg}`);
  if (!l || typeof l !== 'object' || Array.isArray(l)) return err('is not an object');

  for (const k of Object.keys(l)) if (!KEYS.includes(k)) err(`unknown field "${k}"`);
  if (typeof l.id !== 'string' || !UUID.test(l.id)) err('id must be a UUID');

  if (typeof l.title !== 'string' || !l.title.trim()) err('title is required');
  else if (l.title.length > 80) err('title must be 80 characters or fewer');

  if (!Number.isInteger(l.price) || l.price < 0) err('price must be a whole number of dollars');
  if (!Number.isInteger(l.beds) || l.beds < 0) err('beds must be a whole number');
  if (typeof l.baths !== 'number' || l.baths < 0 || !Number.isInteger(l.baths * 2)) err('baths must be a number in steps of 0.5');

  for (const [k, cap] of Object.entries(TEXT_CAPS)) {
    if (typeof l[k] !== 'string') err(`${k} must be text`);
    else if (l[k].length > cap) err(`${k} must be ${cap} characters or fewer`);
  }

  if (!STATUSES.includes(l.status)) err('status is not one of the allowed values');
  if (typeof l.mlsUrl !== 'string' || (l.mlsUrl !== '' && !httpsUrl(l.mlsUrl))) err('MLS link must be an https:// URL');
  if (typeof l.published !== 'boolean') err('published must be true or false');

  if (!Array.isArray(l.photos) || l.photos.length < 1 || l.photos.length > 5) err('needs 1 to 5 photos');
  else if (!l.photos.every((p) => isAllowedPhotoUrl(p, extraPhotoOrigin))) err('has a photo from an unknown host');
}

export function validateListings(input, { extraPhotoOrigin = '' } = {}) {
  if (!Array.isArray(input)) return { ok: false, errors: ['listings must be a list'] };
  const errors = [];
  const seen = new Set();
  input.forEach((l, i) => {
    checkListing(l, i + 1, errors, extraPhotoOrigin);
    if (l && typeof l.id === 'string') {
      if (seen.has(l.id)) errors.push(`Listing ${i + 1}: duplicate id`);
      seen.add(l.id);
    }
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, listings: input.map((l) => Object.fromEntries(KEYS.map((k) => [k, l[k]]))) };
}

export function publicDoc(doc) {
  return {
    updatedAt: doc.updatedAt,
    listings: doc.listings.filter((l) => l.published).map(({ published, ...rest }) => rest),
  };
}

export function referencedPhotos(listings) {
  return new Set(listings.flatMap((l) => l.photos));
}

const unsplash = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1200&q=80`;
const seed = (n, title, price, beds, baths, area, status, photo, extra = '') => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  title, price, beds, baths, area, status, description: '', mlsUrl: '', extra,
  photos: [unsplash(photo)], published: true,
});

// Today's placeholder cards, so the live page looks unchanged until the owner edits them.
export const SEED_DOC = Object.freeze({
  version: 1,
  rev: 0,
  updatedAt: '2026-12-08T00:00:00.000Z',
  listings: [
    seed(1, 'Modern inner-city home', 849900, 4, 3.5, 'Altadore', 'Featured', 'photo-1600585154526-990dced4db0d'),
    seed(2, 'Bright family retreat', 679900, 3, 2.5, 'Mahogany', 'Just listed', 'photo-1576941089067-2de3c901e126'),
    seed(3, 'Stylish condo investment', 329900, 2, 2, 'Beltline', 'Airbnb ready', 'photo-1505693416388-ac5ce068fe85', 'STR-friendly'),
    seed(4, 'Charming bungalow', 524000, 3, 2, 'Signal Hill', 'Coming soon', 'photo-1570129477492-45c003edd2be'),
    seed(5, 'Executive estate', 1249000, 5, 4, 'Aspen Woods', 'Sold', 'photo-1512917774080-9991f1c4c750'),
    seed(6, 'Downtown loft', 289900, 1, 1, 'Currie', 'Investor pick', 'photo-1493809842364-78817add7ffb'),
  ],
});
