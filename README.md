# Video Ministry Site

Facebook-video ministry site: browse teachings by Scripture (book/chapter/verse ranges),
subject (one per video) and tags (many per video); verse-of-the-day banner; single-admin
login with rate limiting. No comments. JSON storage — no database.

## Stack
- Node.js 18+ / Express (the only dependency). Running the tests needs Node 21+.
- Data: `data/*.json` (videos, subjects, tags, verse of the day, 66-book reference data)
- APIs: bible-api.com for verse text (no key; called by the visitor's browser and cached in `localStorage`).
  Facebook's video plugin iframe for embeds.

## Set the admin passphrase (do this first)
```bash
node hash-password.js "your secret passphrase"
```
Copy the printed `ADMIN_PASSWORD_HASH=...` line into a `.env` file (see `.env.example`),
plus a `SESSION_SECRET` (any long random string). Never commit the real `.env`.

## Run locally
```bash
npm install
npm start          # http://localhost:3000
npm test           # 72 automated tests (Node's built-in runner, no extra packages)
```

## Deploy to GoDaddy (Deploy → Node.js app → Upload a zip)
1. Upload this project as a zip (without `node_modules` and without `data/*.backup-*.json`).
2. In the Node.js app settings: **Startup file** = `server.js`, Node version 18+.
3. Add environment variables: `ADMIN_PASSWORD_HASH` and `SESSION_SECRET`
   (or upload a `.env` file to the app root).
4. Run npm install / "Run NPM Install" in the panel, then restart the app.

> ⚠ Until Week 7's deployment work is done, uploading a new zip can overwrite `data/videos.json`
> on the server. Download a copy of the live `data/` folder before every redeploy.

Optional environment variables:
- `DATA_DIR`: folder for the editable data files (videos, subjects, tags, votd). Default `./data`.
  `books.json` always comes from the app's own `data/` folder.
- `SITE_TIMEZONE`: overrides `"timezone"` in `votd.json` (e.g. `America/Chicago`).

## Site pages
| URL | What it shows |
|-----|---------------|
| `/` | Verse of the day, featured video, subject links |
| `/videos` | All videos, with filters for book, chapter, verse, testament, subject, tags and search, plus sorting and 24 per page |
| `/videos/12` | One video (shareable link) |
| `/books` | All 66 books with how many videos teach from each |
| `/books/43` (or `/books/john`) | A book's chapters with video counts per chapter |
| `/tags` | All tags with counts |
| `GET /api/votd` | Today's scheduled verse as JSON (reference, translation, message, related video) |
| `/login`, `/admin` | Admin (see Week 6) |

Filter links can be shared, e.g. `/videos?book=43&ch=3&vs=16&subject=1&tag=hope&tag=prayer&match=any&sort=newest&page=2`.
- **Scripture filters match overlapping passages.** John 3:16 finds a video on John 3:1–21; John 3 finds anything that touches chapter 3.
  A video matches if **any** of its passages matches.
- **Tags:** several `tag=` values must all match by default; `match=any` makes any one enough.
- **Search** looks at titles, descriptions, subjects and tags. A typed reference like `jn 3:16`,
  `1 cor 13`, `Ps 23; John 10` or just `Romans` also finds the videos covering it.
- **Sort:** `scripture` (canonical order, the default), `newest`, `oldest`, `subject`, `title`.

## Data files

### `data/books.json`: reference data (don't edit by hand)
One line per book:
```json
{"id":43,"name":"John","abbrev":"John","book_order":43,"testament":"NT","aliases":["John","Jhn","Jn","Joh"],"chapter_count":21,"verses":[51,25,36,...]}
```
- `verses[n-1]` = number of verses in chapter `n`.
- **Versification is KJV** (1,189 chapters, 31,102 verses; the tests check these totals). A few other translations
  number some verses differently (Psalm titles, 3 John 14–15, Malachi 4 in some Bibles). References are validated
  against KJV numbering.
- `aliases` are matched ignoring case, dots and spaces, with `I`/`II`/`III`/`First`/`Second`/`Third` accepted for the number.
  An unambiguous prefix of a name also works (`Roma` → Romans). Regenerate with `node scripts/add-book-metadata.js`.
- No verse text is stored on the server. The visitor's browser fetches it from bible-api.com.

### `data/videos.json`
```json
{
  "id": 12,
  "title": "Peace in the storm",
  "description": "…",
  "facebook_url": "https://www.facebook.com/watch/?v=10153231379946729",
  "facebook_video_id": "10153231379946729",
  "presenter_id": null,
  "subject_id": 3,
  "tags": ["hope", "comfort"],
  "scriptures": [
    { "book_id": 40, "chapter_start": 8, "verse_start": 23, "chapter_end": null, "verse_end": 27 },
    { "book_id": 19, "chapter_start": 46, "verse_start": 1,  "chapter_end": null, "verse_end": null }
  ],
  "featured": false,
  "published_at": 1763100000000,
  "updated_at": 1763100000000
}
```
- `scriptures[0]` is the primary passage, used for sorting. A video can have any number of passages.
- `tags` hold tag **slugs** and `subject_id` an id. Names are looked up when a page is shown and never copied in.
- `presenter_id` is filled in during Week 6. `facebook_video_id` is extracted from the URL when possible.

How a scripture reference is stored (the server normalizes every save):

| Meaning | `chapter_start` | `verse_start` | `chapter_end` | `verse_end` | Shown as |
|---|---|---|---|---|---|
| Single verse | 3 | 16 | null | null | John 3:16 |
| Verses in one chapter | 3 | 16 | null | 18 | John 3:16–18 |
| Whole chapter | 3 | null | null | null | John 3 |
| Several whole chapters | 3 | null | 5 | null | John 3–5 |
| Across chapters | 3 | 16 | 4 | 2 | John 3:16–4:2 |

- An end chapter entered without an end verse runs to the **last verse of that chapter** (3:16 → ch 4 = John 3:16–4:54).
- A range stays within one book. A passage that crosses books is entered as two references.
- One-chapter books may be typed by verse alone (`Jude 24` = Jude 1:24).

### `data/tags.json`, `data/subjects.json`
```json
[{ "slug": "holy-spirit", "name": "Holy Spirit" }]      // tags.json
[{ "id": 1, "name": "Faith" }]                         // subjects.json
```
Tags typed in the admin form are added to `tags.json` automatically.

### `data/votd.json`: verse of the day
```json
{
  "translation": "kjv",
  "translation_name": "King James Version",
  "timezone": "America/New_York",
  "dates": {
    "12-25":      { "ref": "Luke 2:11", "message": "Merry Christmas!" },
    "2027-04-04": { "ref": "Matthew 28:6", "message": "He is risen!", "video_id": 12 }
  },
  "verses": ["Genesis 1:1", "Genesis 1:27", "…466 references…"]
}
```
- One verse per day, by the date in `timezone`, walking through `verses` in order and then starting over.
- A `dates` entry overrides a day. `MM-DD` repeats every year; `YYYY-MM-DD` applies to that date only and wins over `MM-DD`.
  Use exact dates for moving holidays like Easter.
- `message` (optional) shows under the verse. `video_id` (optional) picks the related teaching; otherwise the newest
  video covering the verse is linked automatically, or a "Teachings on this passage" link is shown.
- **The server only decides which verse.** It renders the card with `data-ref`, `data-translation` and `data-date`
  attributes. The visitor's browser (`public/js/votd.js`) then fetches the text from bible-api.com in the background,
  so the page never waits on the API.
- The browser caches verse texts in `localStorage` (newest 30), so repeat visits don't call the API.
  If storage is blocked, it just fetches.
- Requests time out after 4s and are retried twice (after 5s, then 10s). After that the card shows
  "temporarily unavailable". bible-api.com allows browser requests (CORS `*`) and limits each visitor to ~15 requests per 30s.
- Verses longer than 180 characters show the first ~160 (cut at a word) with a "Show full verse" button.

### Backups & safety
- Every save writes to a temp file first, then swaps it into place, so a crash never leaves a half-written file.
- If a data file won't parse, the site **refuses to start** with a clear error instead of starting empty
  and overwriting real content. Restore the file from a backup and restart.
- Old-format data (from before Week 5) is converted automatically on startup, with
  `videos.backup-<time>.json` / `tags.backup-<time>.json` written first. To convert by hand, run `node scripts/migrate-data.js`.

## Code layout
| File | Purpose |
|---|---|
| `server.js` | Routes and admin. `createApp({ dataDir })` is used by the tests |
| `views.js` | HTML for every page |
| `lib/scripture.js` | Validate, normalize, format, compare and parse references |
| `lib/filter.js` | `/videos` filters, sorting, pagination, chips, counts |
| `lib/votd.js` | Verse of the day schedule: which verse today, overrides, related video |
| `public/js/votd.js` | Browser: fetches and caches verse text, retries, show-more toggle |
| `public/js/main.js` | Browser entry point loaded on every page |
| `lib/store.js` | Safe JSON load/save/backup |
| `lib/migrate.js` | Converts old data to the current format |
| `scripts/` | `migrate-data.js`, `add-book-metadata.js` |
| `test/` | `npm test` |

## Notes
- Wife's workflow: post video to Facebook (set **Public**, ideally on a **Page**) →
  copy the link → paste into /admin with title, subject, scripture, tags.
- Scripture validation is enforced twice: the admin form only offers valid
  chapter/verse combinations, and the server re-checks every submission.
- Login: 5 failed attempts per IP → 15-minute lockout, 1s delay per attempt.

---

# Roadmap

| Week | Focus | Status |
|------|-------|--------|
| **5** | Scripture data → video data format → public filter/sort → verse of the day | ✅ Done 2026-11-28 (72 tests passing) |
| **6** | Admin login & security, Facebook video picker, add/edit videos, presenter info | Next |
| **7** | Bulk video import, testing, deployment | |

Check items off as they land.

---

## Week 5 — Data, browsing, verse of the day ✅

### 5.1 Scripture data (`data/books.json`)
- [x] Structure verified: 66 books, canonical order, verse counts match chapter counts, KJV totals.
- [x] `testament` (`OT`/`NT`) on every book (39 / 27).
- [x] `aliases` for every book (no alias points at two books; the tests check this).
- [x] KJV versification documented (see "Data files").
- [x] Verse text: not stored on the server. Fetched by the browser from bible-api.com (see 5.4).

### 5.2 Video record format (`data/videos.json`)
- [x] Flat fields replaced by a `scriptures` array (several passages per video; the first is primary).
- [x] Added `presenter_id` and `facebook_video_id` now, so Week 6 needs no second migration.
- [x] Migration (`lib/migrate.js`), automatic on startup and by script, backs up first and is safe to re-run.
- [x] `subject_name` no longer stored. Names are looked up when pages are shown.
- [x] `tags.json` is now `[{slug, name}]`. Every tag used by a video exists in it (the sample's `faith` tag was added).
- [x] Safe saves (temp file + rename).
- [x] A corrupt data file stops startup instead of being treated as empty.
- [x] Fixed: scripture references now show on cards and in the admin table (`ref_display` was never set).
- [x] Fixed: whole-chapter ranges show as `John 3–5` (was `John 3–5:undefined`).
- [x] Fixed: an end chapter without an end verse runs to the end of that chapter (was the same verse number).

### 5.3 Filter & sort on `/videos`
- [x] Book → chapter → verse cascading filters (work without JavaScript too), grouped by testament, plus a testament filter.
- [x] Overlap matching, against any of a video's passages.
- [x] Multiple tags with all/any.
- [x] Subject filter. Subject chips on the home page and on cards link to it, and tag chips link to their filter.
- [x] Sort: scripture, newest, oldest, subject A–Z, title A–Z.
- [x] All filters in the URL (shareable). Junk values are ignored safely.
- [x] `/books` and `/books/:id` index pages with counts.
- [x] `/tags` index page with counts.
- [x] Active-filter chips with ✕ to remove each, and "Clear all".
- [x] Pagination (24 per page) and lazy-loaded embeds.
- [x] Typed references in the search box (`jn 3:16`, `1 cor 13`, `Romans`).
- [x] Added: `/videos/:id` page for a single video.

### 5.4 Verse of the day
- [x] `data/votd.json` with 466 references. Each is a valid reference, and each was checked once against bible-api.com.
- [x] Per-date overrides (yearly or one-time) with an optional message and video.
- [x] Related teaching link (newest video covering the verse, or a chosen `video_id`).
- [x] "Today" uses the site's time zone (`America/New_York` by default; change it in `votd.json` or with `SITE_TIMEZONE`).
- [x] Verse text fetched **in the visitor's browser** (async, in the background), so pages never wait on the API.
- [x] 4s timeout. Two retries with `setTimeout`, then a friendly fallback.
- [x] Browser cache in `localStorage` (try/catch wrapped, newest 30 texts).
- [x] `GET /api/votd` JSON endpoint.
- [x] Translation: KJV (matches the versification), shown as "(KJV)".
- [x] Truncation clarified: verses over 180 characters show ~160 characters plus "Show full verse".

---

## Week 6 — Admin, security, Facebook picker, presenter

### 6.1 Login & security
- [ ] Refuse to start if `SESSION_SECRET` is unset. Today it falls back to
      `dev-secret-change-me`, which lets **anyone forge an admin cookie**.
- [ ] Login rate limiting trusts the first `X-Forwarded-For` value, which the visitor's browser can set,
      so the lockout is easy to bypass. Use the address added by the host's proxy, and cap or clean up the `attempts` map.
- [ ] Add the `Secure` flag to the session cookie.
- [ ] Compare the session signature in constant time.
- [ ] Make logout invalidate sessions (e.g. a session version number in a settings file).
- [ ] Add a CSRF token to admin forms (`SameSite=Strict` already blocks most cases).
- [ ] Add security headers (`X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`).
- [ ] Let the admin change the passphrase from within the admin section (optional).

### 6.2 Select videos from the Facebook API
Pasting a link stays available as a fallback.
- [ ] Decide the source: a **Facebook Page** (needed for the Graph API; personal-profile videos
      can't be listed by an app).
- [ ] Create a Meta app and get a long-lived **Page access token** with `pages_read_engagement`
      (plus `pages_show_list`). Store it as `FB_PAGE_ID` / `FB_PAGE_TOKEN` env vars, never in `data/`.
- [ ] Admin "Pick from Facebook" screen: list the Page's videos (`GET /{page-id}/videos?fields=id,title,description,permalink_url,picture,created_time,length`),
      with thumbnails, paging, and a "✓ already added" marker (matched on `facebook_video_id`).
- [ ] Choosing a video fills in the add form (URL, title, description, publish date) for the admin to complete.
- [ ] Handle token expiry and errors with a clear admin message. Record the token's expiry date.
- [ ] Optionally use Meta oEmbed for embeds or thumbnails (needs an app token). Today the plain plugin iframe is used.

### 6.3 Add / edit videos
- [ ] Form fields: book, chapter, verse range (**several passages per video**, with add/remove rows),
      subject, tags, presenter, featured. (Today the form edits the first passage and keeps any others untouched.)
- [ ] A validation error while editing drops the hidden `id`, so the next save
      **creates a duplicate**. Keep the `id` on error.
- [ ] The URL check rejects links from the Facebook app (`fb.watch/…`, `m.facebook.com/…`).
- [ ] Tag entry: replace the single-value `<datalist>` with an input that suggests each comma-separated tag.
- [ ] Admin screens to manage subjects and tags (add, rename, merge, delete with usage count).
- [ ] Admin screen to set the verse/message of the day for a given date (writes `votd.json` `dates`).
- [ ] Write a timestamped backup of `videos.json` on every admin save (keep the last N).
- [ ] Admin video list: search and filter (reuse `lib/filter.js`).

### 6.4 Presenter information
- [ ] New `data/presenters.json`:
      `[{ "id": 1, "name": "…", "title": "…", "bio": "…", "photo": "/img/presenters/1.jpg", "links": { "facebook": "…" } }]`
      (a list allows guest speakers later. A one-person site just has one entry.)
- [ ] Public **About / Presenter** page with photo, bio and links.
- [ ] Show the presenter on video cards. Add a "filter by presenter" option on `/videos`.
- [ ] Admin screen to edit presenter info and upload a photo.

---

## Week 7 — Bulk import, testing, deployment

### 7.1 Bulk video import
- [ ] **Import from Facebook:** select many Page videos at once (6.2 list with checkboxes) →
      create draft records.
- [ ] **Import from CSV:** columns `facebook_url, title, description, subject, presenter, tags, scripture`,
      where `scripture` is written text like `John 3:16-21; Ps 46:1` (`scripture.parse()` already handles this).
- [ ] Preview screen before saving: one row per video, showing errors (invalid reference,
      unknown subject, duplicate URL) and any new subjects or tags that will be created.
- [ ] `status: "draft" | "published"` on videos so imported items stay hidden until reviewed.
- [ ] Back up `videos.json` before every import. Add an "undo last import" button.

### 7.2 Testing
- [x] Unit and route tests with `node --test` (scripture, filters, verse of the day, store, migration, pages, admin save).
- [ ] Tests for the Week 6 work: login lockout, CSRF, Facebook picker (mocked), presenter pages.
- [ ] Manual checklist: phone layout, Facebook embeds (public video vs. private), VOTD fallback when the API is down.

### 7.3 Deployment
- [ ] **Redeploying a zip can overwrite `data/videos.json`** and lose content added through the admin.
      Point `DATA_DIR` (supported now) at a folder outside the app, or never include `data/videos.json` in the zip.
- [ ] Set production env vars: `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `FB_PAGE_ID`, `FB_PAGE_TOKEN`, `DATA_DIR`, `SITE_TIMEZONE`.
- [ ] HTTPS on the domain (needed for the `Secure` cookie).
- [ ] Clear up the GoDaddy vs. cPanel wording and write a step-by-step deploy and backup guide.
- [ ] Support vertical videos and reels in embeds (not just a fixed 560×314).
- [ ] Remove the sample video and seed the real subjects, tags and presenter.
- [ ] Smoke test on the live site, then do the first real backup.
