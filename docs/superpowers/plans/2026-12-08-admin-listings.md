# Admin Page + Listings CRUD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A password-protected `/admin` page where the owner creates, edits, reorders and deletes listings with 1–5 photos, and the public Listings page renders from that data.

**Architecture:** Static `index.html` + new `admin.html` on Vercel. Vercel Node functions in `api/` are thin wrappers over testable handlers in `lib/handlers.js`, which use a storage interface (`lib/store.js`) backed by Vercel Blob in production and an in-memory store in tests and local dev. Data = immutable versioned JSON docs in Blob plus a published-only public mirror.

**Tech Stack:** Node 22 (ESM, `"type": "module"`), `@vercel/blob`, Web-standard `Request`/`Response` handlers, `node:test`, vanilla JS/CSS in the browser (no framework, no build step).

**Spec:** `docs/superpowers/specs/2026-12-08-admin-listings-design.md`

## Global Constraints

- Branch: `feature/admin-listings`. Never commit to `main`.
- No secrets in the repo or in browser JS. Env vars: `ADMIN_PASSWORD`, `SESSION_SECRET`, `BLOB_READ_WRITE_TOKEN` (already set on Vercel project `yyctoni`).
- Session cookie `admin_session`: `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`.
- Failed login waits ~1000 ms before responding.
- Listing fields and caps: `title` required ≤80, `price` integer ≥0 (CAD), `beds` number ≥0, `baths` number ≥0 (halves allowed), `area` ≤60, `status` ∈ `["", "Featured", "Just listed", "Coming soon", "Airbnb ready", "Investor pick", "Sold"]`, `description` ≤600, `extra` ≤60, `mlsUrl` empty or `https:` URL, `published` boolean, `photos` 1–5 URLs, `id` UUID. Unknown fields rejected.
- New photo URLs must be on this store's host `*.public.blob.vercel-storage.com`; seed photos may be `https://images.unsplash.com/...`.
- Upload: ≤4 MB body, content types `image/webp`, `image/jpeg`, `image/png`. Browser resizes to max 1600 px long edge, WebP quality 0.82.
- Public API: `Cache-Control: s-maxage=60, stale-while-revalidate=300`. Admin API: `Cache-Control: no-store`.
- Listing text is rendered with `textContent`/`setAttribute` only — never `innerHTML` with listing data.
- `admin.html` and `/api/*`: `noindex` (meta + `X-Robots-Tag`).
- Card markup/classes must match today's (`.bh-listing`, `.bh-listing-img`, `.bh-listing-chip`, `.bh-listing-body`, `bh-reveal`).

## Review Focus

1. **Two tabs or a stale tab saving** — the second save must get a clear "someone saved since you opened this, reload" message, not silently overwrite. (Task 5 test `put with stale baseRev returns 409`; Task 7 UI.)
2. **HTML/script typed into a listing title or description** — appears as literal text on the public page and in admin. (Task 3 test keeps text verbatim; Task 6/7 manual check with `<img src=x onerror=alert(1)>`.)
3. **iPhone HEIC photo or a corrupt file picked** — admin shows "Couldn't read this photo — try a JPEG or PNG" for that file and keeps the rest. (Task 7.)
4. **Session expires mid-edit** — save returns 401; admin shows the login box over the form, and after logging in the save is retried with the user's edits intact. (Task 5 test `put without cookie returns 401`; Task 7 UI.)
5. **No data yet / API down** — first deploy shows the 6 seed listings; if the API fails the public page shows the "contact Toni" fallback, never an empty grid. (Task 5 test `public get with empty store returns seed`; Task 6.)

---

### Task 1: Project scaffolding, routing config, shared formatters

**Files:**
- Create: `package.json`, `vercel.json`, `js/listing-format.js`
- Modify: `.gitignore` (add `node_modules/`)
- Test: `tests/listing-format.test.js`

**Interfaces:**
- Produces: `js/listing-format.js` (browser + Node ESM, no DOM):
  - `formatPrice(n: number) -> string` — `849900 → "$849,900"`
  - `metaLine(l: {beds, baths, area, extra}) -> string` — joins with `" · "`: `"4 bed · 3.5 bath · Altadore"`, adds `extra` when non-empty, omits empty `area`.
  - `STATUSES: string[]` — exact list from Global Constraints.

- [ ] **Step 1:** `package.json`: `"private": true`, `"type": "module"`, `"engines": {"node": ">=20"}`, `"scripts": {"test": "node --test tests/", "dev": "node scripts/dev.js"}`, dependency `@vercel/blob` (latest; `npm install @vercel/blob`). No build script.
- [ ] **Step 2:** `vercel.json`:
  ```json
  {
    "cleanUrls": true,
    "rewrites": [{ "source": "/(about|services|listings|contact)", "destination": "/index.html" }],
    "headers": [
      { "source": "/admin", "headers": [{ "key": "X-Robots-Tag", "value": "noindex" }] },
      { "source": "/api/(.*)", "headers": [{ "key": "X-Robots-Tag", "value": "noindex" }] }
    ]
  }
  ```
- [ ] **Step 3: Write failing tests** `tests/listing-format.test.js`:
  - `formatPrice(849900) === "$849,900"`, `formatPrice(0) === "$0"`, `formatPrice(1249000) === "$1,249,000"`
  - `metaLine({beds:4,baths:3.5,area:"Altadore",extra:""}) === "4 bed · 3.5 bath · Altadore"`
  - `metaLine({beds:2,baths:2,area:"Beltline",extra:"STR-friendly"}) === "2 bed · 2 bath · Beltline · STR-friendly"`
  - `STATUSES.length === 7 && STATUSES[0] === ""`
- [ ] **Step 4:** `npm test` → FAIL (module not found).
- [ ] **Step 5:** Implement `js/listing-format.js` (`Intl.NumberFormat('en-CA')`, no decimals).
- [ ] **Step 6:** `npm test` → PASS.
- [ ] **Step 7: Commit** `chore: add package.json, vercel.json routing, listing formatters`

### Task 2: Auth helpers

**Files:**
- Create: `lib/auth.js`
- Test: `tests/auth.test.js`

**Interfaces:**
- Produces:
  - `signSession(secret: string, nowMs: number, ttlSec = 604800) -> string` — `"<expiryMs>.<hex HMAC-SHA256(expiryMs, secret)>"`
  - `verifySession(token: string|undefined, secret: string, nowMs: number) -> boolean`
  - `passwordMatches(input: string, expected: string) -> boolean` — compare SHA-256 digests with `crypto.timingSafeEqual`; false if `expected` is empty.
  - `readCookie(request: Request, name: string) -> string|undefined`
  - `sessionCookie(token: string) -> string` / `clearedCookie() -> string` (full `Set-Cookie` values per Global Constraints; cleared = `Max-Age=0`)
  - `isAdmin(request: Request, env: {SESSION_SECRET}, nowMs: number) -> boolean`

- [ ] **Step 1: Write failing tests:** valid token verifies; token verified after expiry → false; tampered signature → false; tampered expiry → false; token signed with other secret → false; `undefined`/garbage → false; `passwordMatches("a","a")` true, `("a","b")` false, `("","")` false; `readCookie` finds `admin_session` among several cookies; `sessionCookie` contains `HttpOnly`, `Secure`, `SameSite=Strict`, `Max-Age=604800`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement with `node:crypto`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: session signing and password check`

### Task 3: Listing validation, public view, seed

**Files:**
- Create: `lib/listings.js`
- Test: `tests/listings.test.js`

**Interfaces:**
- Consumes: `STATUSES` from `js/listing-format.js`.
- Produces:
  - Doc shape: `{ version: 1, rev: number, updatedAt: string, listings: Listing[] }`
  - `validateListings(input: unknown) -> { ok: true, listings: Listing[] } | { ok: false, errors: string[] }` — input is the `listings` array; errors are human-readable and name the listing index + field, e.g. `"Listing 2: title is required"`.
  - `publicDoc(doc) -> { updatedAt, listings }` — published only, `published` field removed.
  - `referencedPhotos(listings) -> Set<string>`
  - `SEED_DOC` — `rev: 0`, today's 6 cards from `index.html` (~line 3570–3627) with their Unsplash URLs, titles, prices, beds/baths/areas, chips, `extra: "STR-friendly"` on the Beltline condo, all `published: true`, fixed UUIDs.

- [ ] **Step 1: Write failing tests:** valid seed listings pass; missing title fails with `"Listing 1: title is required"`; 0 photos fails; 6 photos fails; status `"Hot"` fails; `mlsUrl: "javascript:alert(1)"` fails; photo URL `http://evil.example/x.jpg` fails; Blob-host and Unsplash URLs pass; unknown field `foo` fails; price `"849,900"` (string) fails; title `<img src=x onerror=alert(1)>` passes and is returned unchanged; `publicDoc` drops drafts and the `published` key; `SEED_DOC.listings.length === 6` and validates.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: listing validation, public view and seed data`

### Task 4: Storage layer (Blob + in-memory)

**Files:**
- Create: `lib/store.js`
- Test: `tests/store.test.js` (memory store only; the Blob store is exercised in Task 8 on a preview deploy)

**Interfaces:**
- Produces two factories with the same shape:
  - `createBlobStore({ token: string })` and `createMemoryStore()` →
    - `readLatest() -> Promise<Doc|null>` — highest-rev `versions/listings-<rev 8-digit zero-padded>.json` (Blob: `list({prefix:'versions/'})`, all pages, then `fetch(url)`); `null` if none.
    - `writeVersion(doc) -> Promise<void>` — `put(..., { access:'public', addRandomSuffix:false, contentType:'application/json' })`
    - `pruneVersions(keep = 20) -> Promise<void>`
    - `readMirror() -> Promise<object|null>` — `data/listings.json`
    - `writeMirror(publicDoc) -> Promise<void>` — `allowOverwrite: true, cacheControlMaxAge: 60`
    - `putPhoto(pathname, body: ArrayBuffer, contentType) -> Promise<string /*url*/>`
    - `listPhotoUrls() -> Promise<string[]>` — everything under `listings/`
    - `deleteUrls(urls: string[]) -> Promise<void>` — Blob `del` (no-op on empty)
  - Blob `readMirror` fetches `https://<storeId lowercased>.public.blob.vercel-storage.com/data/listings.json`, store id parsed from the token (`vercel_blob_rw_<storeId>_<secret>`); 404 → `null`.

- [ ] **Step 1: Write failing tests** (memory store): empty store `readLatest() === null`; after writing revs 1, 2, 10 `readLatest().rev === 10` (proves numeric, not lexical, ordering via padding); `pruneVersions(2)` leaves revs 2 and 10; `putPhoto` returns a URL ending in the pathname; `deleteUrls` removes it from `listPhotoUrls()`; mirror round-trips.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement both. Memory store URLs: `https://memory.public.blob.vercel-storage.com/<pathname>` so they pass validation.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: blob and in-memory storage`

### Task 5: API handlers, Vercel wrappers, local dev server

**Files:**
- Create: `lib/handlers.js`, `api/login.js`, `api/logout.js`, `api/listings.js`, `api/upload.js`, `scripts/dev.js`
- Test: `tests/handlers.test.js`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `createHandlers({ store, env, now = Date.now, delay = ms => new Promise(r => setTimeout(r, ms)) })` →
  `{ login, logout, getListings, putListings, upload }`, each `(request: Request) -> Promise<Response>`, JSON bodies.
  - `login` (POST `{password}`): 200 + `Set-Cookie` on match; else `await delay(1000)` then 401 `{error:"Wrong password"}`.
  - `logout` (POST): 200 + cleared cookie.
  - `getListings` (GET): no `all` param → mirror, else `publicDoc(SEED_DOC)`; public cache header. `?all=1` → 401 unless admin; returns `readLatest() ?? SEED_DOC`; `no-store`.
  - `putListings` (PUT `{baseRev, listings}`): 401 unless admin; 400 `{errors}` if invalid; 409 `{error:"stale", rev}` if `baseRev !== current.rev`; else write `rev+1` version, write mirror, prune to 20, delete photos under `listings/` not referenced; 200 with the new doc.
  - `upload` (POST `?listingId=<uuid>`, raw body, `Content-Type` header): 401 unless admin; 400 bad UUID; 415 bad type; 413 if >4 MB; 200 `{url}` stored at `listings/<listingId>/<randomUUID>.<webp|jpg|png>`.
- Vercel wrappers (`api/*.js`): build handlers once with `createBlobStore({ token: process.env.BLOB_READ_WRITE_TOKEN })` and `process.env`; export the Web-standard methods, e.g. `export const POST = (req) => h.login(req)`. If Vercel rejects named-method exports for this project type, use `export default { fetch(req) { … dispatch on req.method … } }`.
- `scripts/dev.js`: `node:http` server on port 3000 that serves the repo's static files (with the same clean-URL + rewrite rules as `vercel.json`) and sends `/api/*` to handlers built with `createMemoryStore()` and `env = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? "dev", SESSION_SECRET: "dev-secret" }`. Converts `IncomingMessage` ↔ `Request`/`Response`.

- [ ] **Step 1: Write failing tests** (memory store, `delay` stub records calls, fixed `now`):
  - `login wrong password returns 401 after delay` (delay called with 1000)
  - `login right password sets admin_session cookie`
  - `public get with empty store returns seed` (6 listings, cache header `s-maxage=60`)
  - `public get hides drafts` (after a put with one draft)
  - `admin get without cookie returns 401`
  - `put without cookie returns 401`
  - `put invalid listing returns 400 with errors`
  - `put with stale baseRev returns 409`
  - `put valid bumps rev, updates mirror, prunes to 20` (do 22 puts)
  - `put deletes orphaned photos` (upload 2, save referencing 1 → other gone)
  - `upload rejects bad listingId (400), gif (415), 5 MB (413); accepts webp (200, url under listings/<id>/)`
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `lib/handlers.js`, then the four wrappers and `scripts/dev.js`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** `npm run dev`, then `curl -s localhost:3000/api/listings` → JSON with 6 listings; `curl -sI localhost:3000/listings` → 200.
- [ ] **Step 6: Commit** `feat: listings API, upload, auth endpoints and local dev server`

### Task 6: Public Listings page renders from the API

**Files:**
- Modify: `index.html` — listings markup (~3569–3628), CSS near `.bh-listings` (~2787), main `<script>` (~3764) or a new `<script type="module">` before `</body>`.

**Interfaces:**
- Consumes: `GET /api/listings` → `{ listings: [{id,title,price,beds,baths,area,status,description,mlsUrl,extra,photos}] }`; `formatPrice`, `metaLine` from `/js/listing-format.js`.

- [ ] **Step 1:** Replace the 6 `<article>`s with `<div class="bh-listings" id="listingsGrid" aria-live="polite">` holding 3 skeleton cards; add a hidden fallback block ("Listings are being updated — contact Toni for current availability." + existing gold "Inquire" button style).
- [ ] **Step 2:** Module script: fetch once on load; build each card with DOM APIs (`<article class="bh-listing bh-reveal" tabindex="0" role="button">`, cover as `style.backgroundImage = 'url("…")'` via `CSS.escape`-safe quoting, chip only if `status`, count badge `"1/N"` when N ≥ 2). Error or empty → hide grid, show fallback.
- [ ] **Step 3:** Gallery overlay (`<dialog>`): large photo, prev/next buttons, ←/→ keys, horizontal swipe (pointer events, 40 px threshold), Esc/close, title, price, `metaLine`, description, "View on MLS®" link when `mlsUrl` (`rel="noopener"`, `target="_blank"`). Opens on click and Enter/Space. Styles use existing `--bh-*` variables so both themes work.
- [ ] **Step 4: Verify** with `npm run dev` in the built-in browser at `http://localhost:3000/listings`: 6 seed cards look like before (compare against live site screenshot), gallery opens/cycles/closes by mouse, keyboard and at 375 px width; light + dark theme; stop the dev server's API (or point fetch at a bad URL temporarily) → fallback shows.
- [ ] **Step 5: Commit** `feat: render public listings from API with photo gallery`

### Task 7: Admin page

**Files:**
- Create: `admin.html` (markup + CSS + `<script type="module">`), `js/image-resize.js`

**Interfaces:**
- Consumes: all `/api/*` endpoints (Task 5), `formatPrice`, `STATUSES`.
- Produces: `js/image-resize.js` → `resizeToWebp(file: File, maxEdge = 1600, quality = 0.82) -> Promise<Blob>` using `createImageBitmap(file, { imageOrientation: 'from-image' })` + `OffscreenCanvas` (fallback `<canvas>`); rejects with `Error("unreadable")` on decode failure.

- [ ] **Step 1:** Shell: `<meta name="robots" content="noindex">`, copies the `--bh-*` dark/light variables and fonts from `index.html`, honours saved theme (`localStorage` key used by `index.html`'s theme toggle).
- [ ] **Step 2:** Login view → `POST /api/login`; on 200 load `GET /api/listings?all=1` and remember `rev`.
- [ ] **Step 3:** List view: rows with cover thumb, title, `formatPrice`, status, Live/Draft pill, Edit, Delete (confirm dialog), ▲/▼ buttons and drag handle (HTML5 drag on desktop) to reorder; "+ New listing"; Log out. Reorder/delete save immediately via PUT.
- [ ] **Step 4:** Edit form with every field from Global Constraints; price input accepts `849,900` and strips non-digits before save; status `<select>` from `STATUSES`; photo strip (max 5, ★ on first, ◀ ▶ reorder, ✕ remove, "+" file picker `accept="image/*" multiple`); each picked file → `resizeToWebp` → `POST /api/upload?listingId=…` with per-photo progress; unreadable file → inline message from Review Focus #3, other files continue. Save disabled while uploads run. `beforeunload` warning when dirty.
- [ ] **Step 5:** Save → `PUT {baseRev, listings}`. 400 → show errors next to fields; 401 → show login over the form, retry the same PUT after login; 409 → banner "Someone saved changes since you opened this. Reload to see them." with Reload button (edits not merged).
- [ ] **Step 6: Verify** with `npm run dev` in the built-in browser at `/admin` (password `dev`), desktop and 375 px: wrong password message; create listing with 5 photos (use a 4000 px JPEG — resized upload < 1 MB); 6th photo blocked; reorder photos and listings; draft hidden on `/listings`; title `<img src=x onerror=alert(1)>` shows as text in admin and on `/listings`; open admin in two tabs, save in both → second gets 409 banner; delete listing → its photos gone from `listPhotoUrls`.
- [ ] **Step 7: Commit** `feat: admin page for listings and photos`

### Task 8: Ship to a preview deployment

**Files:** none new (fixes only, if the preview reveals Blob/runtime differences).

- [ ] **Step 1:** `npm test` → all PASS.
- [ ] **Step 2:** Confirm with the owner that `ADMIN_PASSWORD` and `SESSION_SECRET` are set on Vercel, then (with the owner's OK) push `feature/admin-listings` to GitHub → Vercel builds a preview.
- [ ] **Step 3:** On the preview URL: direct-load `/listings`, `/about`, `/admin` (no 404); public listings show seed; log in, create a listing with 2 photos, confirm it appears on `/listings` within ~60 s and photos load from `*.public.blob.vercel-storage.com`; delete it; check runtime logs for errors.
- [ ] **Step 4:** Commit any fixes; report results. Merging to `main` (which deploys yyc-toni.ca) is the owner's call.
