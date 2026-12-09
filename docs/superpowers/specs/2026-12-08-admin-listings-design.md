# Admin page + listings CRUD — design

Date: 2026-12-08 · Status: draft for approval · Approach: **A (Vercel Functions + Vercel Blob)**

## Why

Listings on yyc-toni.ca are hard-coded in `index.html` (6 placeholder cards with Unsplash photos,
`index.html` ~line 3569). Every change needs a developer edit + deploy. The goal is a
password-protected `/admin` page where the site owner can create, edit, delete and reorder
listings and upload 1–5 photos per listing, with the public Listings page reading from that data.

## Goals

- `/admin`, protected by a single shared password.
- Listings CRUD: create, edit, delete, publish/unpublish (draft), reorder.
- 1–5 photos per listing; first photo is the cover; photos can be reordered and removed.
- Public Listings page renders from stored data, looks the same as today's cards, and gains a
  photo gallery when a listing has more than one photo.
- Usable from a phone (admin will likely be used on mobile).

## Non-goals

- Multiple admin accounts, roles, or audit trail.
- MLS® feed integration / sync.
- Per-listing detail pages with their own URLs (gallery opens as an overlay on `/listings`).
- Changing any other page.

## Anti-goals (failure even if it "works")

- The password, the Blob token or any secret ends up in the repo or in client JS.
- Admin-entered text can inject HTML/JS into the public page (XSS).
- Public page breaks or shows a blank grid if the API fails.
- Uploading a normal phone photo (5–12 MB) fails or is painfully slow.

## Constraints (from the project)

- Single static `index.html`, no build step, no framework, no `package.json` today. Hosted on Vercel.
- Client-side router: `ROUTES` / `PATH_TO_PAGE` (~line 3848). Paths `/about`, `/services`,
  `/listings`, `/contact` currently **404 on direct load** on the live site — no `vercel.json`.
- Card styles exist: `.bh-listings`, `.bh-listing`, `.bh-listing-img`, `.bh-listing-chip`,
  `.bh-listing-body` (~line 2787). Scroll reveal is pure CSS (`.bh-reveal`), so dynamically
  inserted cards animate without JS changes.
- Vercel serverless request body limit is 4.5 MB.
- Vercel Hobby plan is non-commercial per Vercel's terms; this is a business site → Pro
  (~US$20/mo) is the owner's decision, independent of this feature. Blob quotas differ by plan —
  confirm current limits when planning.

## Approaches considered

| | A. Vercel Functions + Blob (**chosen**) | B. Supabase | C. Commit to GitHub + redeploy |
|---|---|---|---|
| Storage | Blob: photos + one `listings.json` | Postgres + Storage | Repo files |
| New accounts | None | Supabase | GitHub token |
| Publish latency | ~≤1 min (CDN cache) | Instant | 30–60 s redeploy |
| Main cost | Vercel lock-in | Free tier pauses on inactivity | Repo bloat, slow publish |

Chosen by the user: **A** — no new service, no database to run, data volume (dozens of listings,
one editor) fits a single JSON document.

## Design

### File layout (new/changed)

```
index.html            (changed) listings section renders from API; gallery overlay
admin.html            (new)     admin UI — separate file so admin code never ships to visitors
api/login.js          (new)     POST password → sets session cookie
api/logout.js         (new)     clears cookie
api/listings.js       (new)     GET public (published only); admin GET all; PUT full list (auth)
api/upload.js         (new)     POST one image (auth) → Blob URL
api/delete-photo.js   (new)     or folded into PUT: removes orphaned photos (builder's call)
lib/auth.js           (new)     sign/verify session token, password compare
lib/listings.js       (new)     validation + read/write of listings.json
package.json          (new)     dependency: @vercel/blob
vercel.json           (new)     rewrites + headers
```

### Data model (`listings.json` in Blob)

```json
{
  "version": 1,
  "updatedAt": "2026-12-08T22:00:00Z",
  "listings": [
    {
      "id": "uuid",
      "title": "Modern inner-city home",
      "price": 849900,
      "beds": 4,
      "baths": 3.5,
      "area": "Altadore",
      "status": "Featured",
      "description": "Optional short paragraph",
      "mlsUrl": "https://… (optional)",
      "extra": "STR-friendly (optional, appended to the bed/bath line)",
      "photos": ["https://<store>.public.blob.vercel-storage.com/listings/<id>/<file>.webp"],
      "published": true
    }
  ]
}
```

- Array order = display order.
- `status` is one of: Featured, Just listed, Coming soon, Airbnb ready, Investor pick, Sold,
  or empty (no chip). (Matches today's chips.)
- `photos`: 1–5 entries; index 0 is the cover. Seed placeholder listings may use external
  Unsplash URLs; new uploads must be on our Blob store host.
- Price stored as integer CAD; formatted `$849,900` on render.

### Authentication

- Env vars (set in Vercel dashboard, never in repo): `ADMIN_PASSWORD`, `SESSION_SECRET`,
  `BLOB_READ_WRITE_TOKEN` (auto-added when a Blob store is connected).
- `POST /api/login` compares password in constant time. On success sets cookie
  `admin_session = <expiry>.<HMAC-SHA256(expiry, SESSION_SECRET)>`;
  `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800` (7 days).
- Failed login: ~1 s delay before responding (no persistent rate-limit store; acceptable for a
  single-admin site with a strong password).
- Every write endpoint verifies the cookie and returns 401 otherwise. `admin.html` checks session
  on load (admin `GET /api/listings?all=1`) and shows the login form on 401.
- Changing `SESSION_SECRET` logs out all sessions.

### API

| Method & path | Auth | Behaviour |
|---|---|---|
| `GET /api/listings` | none | Published listings only. `Cache-Control: s-maxage=60, stale-while-revalidate=300` |
| `GET /api/listings?all=1` | cookie | All listings incl. drafts, uncached |
| `PUT /api/listings` | cookie | Replaces whole list after server-side validation; deletes Blob photos no longer referenced; writes a timestamped backup copy (`backups/listings-<ts>.json`, keep last 20) |
| `POST /api/upload?listingId=…` | cookie | Body = one image (≤ 4 MB, `image/webp`/`jpeg`/`png`). Stores at `listings/<id>/<random>.webp`, returns URL |
| `POST /api/login`, `POST /api/logout` | — | as above |

Whole-list PUT (instead of per-listing endpoints) is deliberate: one editor, small data, and
reorder/edit/delete all become the same simple save. Last write wins.

Server-side validation: required title, price ≥ 0, beds/baths numeric, string length caps
(title 80, area 60, description 600, extra 60), status in allowed set, 1–5 photos, `mlsUrl`
must be `https:`. Reject unknown fields.

Freshness (settled during planning): every save writes an immutable
`versions/listings-<rev>.json` (the source of truth; admin reads the latest via `list()`, so it is
always fresh) and overwrites a public mirror `data/listings.json` containing published listings
only (`cacheControlMaxAge: 60`). Public visitors see changes within about a minute. The doc carries
an integer `rev`; PUT sends `baseRev` and gets 409 if someone saved in between (stale tab
protection). The last 20 versions are kept as backups.

### Admin UI (`admin.html`)

```
┌ Listings admin ─────────────────────── [+ New listing] [Log out] ┐
│ ⠿ ▣ Modern inner-city home   $849,900  Featured    ● Live   [Edit][Delete] │
│ ⠿ ▣ Bright family retreat    $679,900  Just listed ○ Draft  [Edit][Delete] │
└────────────────────────────────────────────────────────────────────────────┘
Edit: [title] [price] [beds] [baths] [area] [status ▾] [extra] [description] [MLS link]
      Photos: [img1★][img2][img3][ + ]   max 5 · drag or ◀▶ to reorder · ✕ to remove
      [x] Published                                        [Save] [Cancel]
```

- Reuses the site's fonts/colours (copy the needed CSS variables; no dependency on index.html).
- Reorder listings and photos with drag on desktop and ◀ ▶ / ▲ ▼ buttons on mobile.
- Photo upload: user picks files → browser resizes to max 1600 px long edge, encodes WebP
  (~0.82 quality) via `<canvas>` → uploads each to `/api/upload` with a progress indicator.
  Handles EXIF orientation (use `createImageBitmap(file, { imageOrientation: 'from-image' })`).
- Photos uploaded during an edit that is then cancelled are orphans: PUT cleanup also deletes any
  blob under `listings/` not referenced by the saved list (sweep via `list({ prefix: 'listings/' })`).
- Delete listing asks for confirmation. Unsaved-changes warning on leaving the edit form.
- `<meta name="robots" content="noindex">` and not linked from the public nav.

### Public Listings page (`index.html`)

- Replace the 6 hard-coded `<article>` cards with an empty `.bh-listings` container filled from
  `GET /api/listings` when the page loads.
- Card markup identical to today; cover photo as background image; chip from `status`; body line
  `"{beds} bed · {baths} bath · {area}[ · {extra}]"`. Add a small "1/5"-style photo-count badge
  when there are 2+ photos.
- Build DOM with `textContent` / `setAttribute` only — never `innerHTML` with listing data.
- Click / Enter on a card opens a gallery overlay: large photo, prev/next, swipe on touch,
  Esc/close button, focus trapped, title + price + description + MLS link if present.
- Loading: show 3 skeleton cards. Error or zero listings: friendly message + "Contact Toni" button.
- Keep the existing "Listing details are illustrative…" note (owner can ask to remove it later).

### Routing / Vercel config

`vercel.json`:
- `cleanUrls: true` so `/admin` serves `admin.html`.
- Rewrites `/(about|services|listings|contact)` → `/index.html` (fixes today's direct-load 404).
- Header `X-Robots-Tag: noindex` on `/admin` and `/api/*`.

### Migration

On first run, if no `listings.json` exists, the API returns a seed built from today's 6
placeholder cards (published, Unsplash photo URLs) so the live site looks unchanged after deploy.
The owner then edits/deletes them in admin. The first save writes the real file.

### Testing

- Unit tests (Node built-in `node:test`, no framework) for `lib/auth.js` (sign/verify, expiry,
  tampering) and `lib/listings.js` (validation rules, orphan-photo diff).
- Manual check with `vercel dev` (or a Vercel preview deployment): login/logout, create with 5
  photos from a phone-size JPEG, reorder, unpublish, delete, public page reflects changes,
  direct-load `/listings` and `/admin`, script-tag text in a title renders as text.

## Owner setup steps (cannot be done from code)

1. ~~Create a Blob store and connect it~~ — done 2026-12-08: store `yyctoni-listings`
   (`store_MxwJ7dBdKxXfC8vd`, public, iad1), connected to project `yyctoni` (team TT Holding);
   `BLOB_READ_WRITE_TOKEN` present for production, preview, development.
2. Add env vars `ADMIN_PASSWORD` (strong, 16+ chars) and `SESSION_SECRET` (random 32+ bytes) —
   owner sets these by hand in the dashboard, marked Sensitive.
3. Plan: owner is staying on Hobby for now (decided 2026-12-08).

## Left to the builder

- Exact Blob SDK calls (`put` with `allowOverwrite`, `del`, `list`) for the current `@vercel/blob`
  version; whether photo cleanup lives in PUT or a separate endpoint.
- Gallery visual details within the existing design language.
- Skeleton/empty-state styling.
