# Video Ministry Site

Facebook-video ministry site: browse teachings by Scripture (book/chapter/verse ranges),
subject (one per video) and tags (many per video); the Bible passage beside each video; verse-of-the-day banner; presenter "About" page;
single-admin login with lockout, CSRF protection and session revocation. No comments. JSON storage — no database.

## Stack
- Node.js 18+ / Express (the only dependency). Running the tests needs Node 21+.
- Data: `data/*.json` (videos, subjects, tags, presenters, verse of the day, 66-book reference data)
- APIs (neither needs a key or token):
  - **bible-api.com**: verse-of-the-day text (called by the visitor's browser and cached in `localStorage`).
  - **Free Use Bible API** (bible.helloao.org): the passage panel on each video page. The server fetches whole
    chapters, keeps the verses in range, and caches them in memory; the browser gets them from `/api/videos/:id/passages`.
- Facebook's video plugin iframe for embeds. Videos are added by pasting their link; no Facebook API or login is used.

## Set the admin passphrase (do this first)
```bash
node hash-password.js "your secret passphrase"
```
Copy the printed `ADMIN_PASSWORD_HASH=...` line into a `.env` file (see `.env.example`),
plus a `SESSION_SECRET` (at least 32 random characters). Never commit the real `.env`.
With `NODE_ENV=production` the app **refuses to start** if either one is missing.

## Run locally
```bash
npm install
npm start          # http://localhost:3000
npm test           # 104 automated tests (Node's built-in runner, no extra packages)
```

## Deploy (GoDaddy Node.js hosting, deploys from GitHub `main`)
1. Push to `main` on GitHub (via a feature branch, see the git workflow in the project rules).
2. GoDaddy → My Apps → the app → **Update Preview**, check the preview link, then **Publish to Live**.
3. **Manage Secrets**: `NODE_ENV=production`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`
   (plus the optional ones below). Restart the app after changing them.

> ⚠ **Check that admin changes survive a redeploy** before entering real content: add a test video on the
> preview, click Update Preview, and see if it is still there. If not, the data must live outside the
> deployed code (`DATA_DIR` on persistent storage, or a database). This is Week 7's storage task.

Optional environment variables:
- `DATA_DIR`: folder for the editable data (videos, subjects, tags, presenters, votd, `settings.json`,
  `uploads/`, `backups/`). Default `./data`. `books.json` always comes from the app's own `data/` folder.
- `SITE_TIMEZONE`: overrides `"timezone"` in `votd.json` (e.g. `America/Chicago`).
- `PASSAGE_TRANSLATION`: the Bible translation in the video-page passage panel, as a bible.helloao.org id.
  Default `BSB` (Berean Standard Bible). Others: `eng_kjv` (King James), `ENGWEBP` (World English Bible), `eng_asv`, `eng_ylt`.

## Site pages
| URL | What it shows |
|-----|---------------|
| `/` | Verse of the day, featured video, subject links |
| `/videos` | All videos, with filters for book, chapter, verse, testament, subject, tags and search, plus sorting and 24 per page. Each card is a preview tile; clicking anywhere on it opens the video page |
| `/videos/12` | One video (shareable link), with its Bible passage in a scrolling panel beside a Reel or under a wide video |
| `/books` | All 66 books with how many videos teach from each |
| `/books/43` (or `/books/john`) | A book's chapters with video counts per chapter |
| `/tags` | All tags with counts |
| `/about` | The presenter: photo, title, years as pastor, background, education, links |
| `GET /api/votd` | Today's scheduled verse as JSON (reference, translation, message, related video) |
| `GET /api/videos/12/passages` | The text of a video's passages as JSON (for the passage panel) |
| `/login`, `/admin` | Admin: add/edit/search videos (several passages each) |
| `/admin/subjects`, `/admin/tags` | Add, rename, delete or merge subjects and tags |
| `/admin/presenters/1` | Edit the presenter and upload a photo |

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
- No verse text is saved in `data/`. The verse of the day is fetched by the visitor's browser from bible-api.com;
  video-page passages are fetched by the server from the Free Use Bible API and kept only in memory.
  The passage panel's default translation (BSB) numbers verses the same as KJV for almost every passage.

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
Tags typed in the admin form are added to `tags.json` automatically. Subjects and tags can be renamed,
deleted or merged on their admin screens (a tag rename keeps its slug, so links keep working).

### `data/presenters.json`: presenters
```json
[{ "id": 1, "name": "Alyona Chase", "title": "Pastor", "bio": "Paragraphs separated by a blank line.",
   "education": [{ "degree": "M.Div.", "school": "…", "year": 2008 }], "pastor_since": 2010,
   "photo": "/uploads/presenter-1-1765000000000.jpg", "links": { "facebook": "https://www.facebook.com/…", "website": "" } }]
```
- Edited at `/admin/presenters/1`. "Years in ministry" is worked out from `pastor_since`.
- A list, so guest speakers can be added later. A video's `presenter_id` picks one; a video without one
  belongs to the first presenter. The presenter filter on `/videos` appears once there are two or more.
- Photos (JPEG/PNG/WebP, up to 2 MB, type checked from the file's bytes) are stored in `DATA_DIR/uploads/`.
- A video's optional `"vertical": true` shows it in a tall 9:16 player (Reels). Reel links set it automatically.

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

### How the two Bible APIs are called
The site uses two different Bible APIs, called two different ways. Neither needs a key.

| | Verse of the day | Passage panel on a video page |
|---|---|---|
| API | **bible-api.com** | **Free Use Bible API** (bible.helloao.org) |
| Who calls the API | The **visitor's browser** (client side) | **Your server** (server side) |
| Translation | KJV (`votd.json`) | BSB (`PASSAGE_TRANSLATION` to change) |
| What it returns | One verse as text | Whole chapters as JSON; the server keeps only the verses in range |
| Cached in | The browser's `localStorage` (newest 30) | The server's memory (newest 300 chapters), shared by every visitor |
| If the API is down | 2 retries, then "temporarily unavailable" | 1 retry, then "unavailable right now"; the video still plays |

**Verse of the day: server decides which verse, browser fetches it and fills the card**
1. `lib/votd.js` `get()` picks today's reference from `data/votd.json`. No API call.
2. `views.js` renders the card with `data-ref="John 3:16"` and `data-translation="kjv"`, and "Loading today's verse…" as placeholder text.
3. In the browser, `public/js/main.js` starts `VerseOfTheDay.load()` (`public/js/votd.js`).
4. `VerseTextService.getText()` checks `localStorage`, otherwise calls `https://bible-api.com/John%203%3A16?translation=kjv`.
5. `render()` puts the text into the card with `textContent`.

**Passage panel: server fetches from the API, browser asks your server and fills the panel**
1. `views.js` renders an empty panel, `<section data-passage-panel data-src="/api/videos/12/passages">`, with a
   `<template id="verse-template">` for one verse. The video page loads `public/js/passage.js`.
2. In the browser, `PassagePanel.load()` calls **your own API**, `GET /api/videos/12/passages`, in the background, so the video shows first.
3. On the server, that route (`server.js`) calls `getPassage()` in `lib/passage.js` for each of the video's passages.
4. `getPassage()` gets each chapter the passage covers, from memory or from
   `https://bible.helloao.org/api/BSB/JHN/3.json`. It keeps only the verses in range and returns
   `{ label, translation, chapters: [{ chapter, verses: [{ verse, text, heading?, para? }] }] }`.
5. Back in the browser, `PassagePanel.show()` clones the `<template>` once per verse, fills in the number and text,
   adds section headings, and puts them in the scrolling box. With several passages, `renderTabs()` makes one button
   for each; clicking one shows that passage, using one listener on the button row for all of them.

Why the difference: the verse of the day is one short verse, the same for everyone all day, so each browser can fetch
and keep it. Passages can be whole chapters, and the API only serves whole chapters. Fetching them on the server means
each chapter is downloaded once for all visitors, and phones receive only the verses they need.

### Saved in the visitor's browser (localStorage)
Site content lives in the JSON files on the server. These small, per-visitor conveniences are saved in each visitor's
own browser instead (`public/js/history.js`). Nobody else sees them, and the site works normally if storage is blocked.

| Key | Properties | Used for |
|---|---|---|
| `vm:viewed` | Array (newest first, up to 50) of `{ id, title, firstViewed, lastViewed, views }` | The "You've watched this before · last viewed Dec 3 · 3 views" banner on a video page, "✓ Viewed" badges on cards, and the home page's **Recently viewed** list |
| `vm:lastSearch` | `{ query, label, savedAt }`: the `/videos` filters and sort (without the page number) and a short description | Coming back to **Videos** from another page reloads the last search, with a "Showing your last search · Start a new search" note |
| `votd:<translation>|<ref>` | `{ text, translation_name, saved }`, newest 30 | The verse-of-the-day text, so repeat visits don't call bible-api.com |

- The last search is only restored when the visitor arrives at a plain `/videos` from **another** page (the nav link, home, a bookmark).
  Clearing or removing filters on `/videos` itself forgets the saved search, so it never traps them.
- Visitors can empty their history with **Clear history** on the home page, and forget the search with **Start a new search**.

### Backups & safety
- Every save writes to a temp file first, then swaps it into place, so a crash never leaves a half-written file.
- If a data file won't parse, the site **refuses to start** with a clear error instead of starting empty
  and overwriting real content. Restore the file from a backup and restart.
- **Every admin save first copies the old file to `backups/`** (`videos.backup-<time>.json`, …), keeping the newest 20 per file.

## Code layout
| File | Purpose |
|---|---|
| `server.js` | Routes and admin. `createApp({ dataDir, env, fetchFn })` is used by the tests |
| `views.js` | HTML for every page |
| `lib/scripture.js` | Validate, normalize, format, compare and parse references |
| `lib/filter.js` | `/videos` filters, sorting, pagination, chips, counts |
| `lib/votd.js` | Verse of the day schedule: which verse today, overrides, related video |
| `public/js/votd.js` | Browser: fetches and caches verse text, retries, show-more toggle |
| `public/js/main.js` | Browser entry point loaded on every page |
| `public/js/player.js` | Fits the Facebook player to its box (Reels need an explicit 9:16 size) |
| `public/js/admin.js` | Admin pages: passage rows, tag chips, photo upload, delete confirmations |
| `lib/security.js` | Signed/versioned sessions, CSRF tokens, login lockout, security headers |
| `lib/facebook-url.js` | Accepts and tidies Facebook video/Reel/share links |
| `lib/passage.js` | Fetches and caches passage text from the Free Use Bible API |
| `public/js/passage.js` | Browser: the scrolling passage panel with a tab per passage |
| `public/js/history.js` | Browser: viewed videos and the remembered search, saved in localStorage |
| `lib/taxonomy.js` | Add/rename/delete/merge subjects and tags |
| `lib/presenters.js` | Presenter form validation, years in ministry, image type check |
| `lib/store.js` | Safe JSON load/save/backup |
| `scripts/` | `add-book-metadata.js` |
| `test/` | `npm test` |

## Notes
- Alyona's workflow: post the video or Reel to Facebook as **Public** → Share → Copy link →
  paste into /admin with title, subject, scripture passages and tags.
  Videos that aren't Public can't play on the site; the "Watch on Facebook" button still works.
- Scripture validation is enforced twice: the admin form only offers valid
  chapter/verse combinations, and the server re-checks every submission.
- Login: 5 failed attempts per IP → 15-minute lockout, 1s delay per attempt. Sessions last 7 days.
  **Log out ends the admin session on every device.** Every admin change needs the page's CSRF token.

---

# Roadmap

| Week | Focus | Status |
|------|-------|--------|
| **5** | Scripture data → video data format → public filter/sort → verse of the day | ✅ Done 2026-11-28 (72 tests passing) |
| **6** | Admin login & security, add/edit videos, Bible passage panel, presenter info | In progress (branch `week6/admin-security`) |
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
- [x] Migration from the old format (done once in Week 5; the migration code was removed in Week 6 since all data is current).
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

## Week 6 — Admin, security, passage panel, presenter

### 6.1 Login & security
- [x] Refuse to start if `SESSION_SECRET` is unset. Today it falls back to
      `dev-secret-change-me`, which lets **anyone forge an admin cookie**.
- [x] Login rate limiting trusts the first `X-Forwarded-For` value, which the visitor's browser can set,
      so the lockout is easy to bypass. Use the address added by the host's proxy, and cap or clean up the `attempts` map.
- [x] Add the `Secure` flag to the session cookie.
- [x] Compare the session signature in constant time.
- [x] Make logout invalidate sessions (e.g. a session version number in a settings file).
- [x] Add a CSRF token to admin forms (`SameSite=Strict` already blocks most cases).
- [x] Add security headers (`X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`).
- [ ] Let the admin change the passphrase from within the admin section (optional).

### 6.2 Videos from Facebook and the Bible passage
- [x] Decided **not** to use the Facebook Graph API: Alyona pastes each video's link (Share → Copy link), so there's
      no Meta app or token to renew. Removed the "Pick from Facebook" screen.
- [x] Accept every Facebook link shape (Reels, `watch?v=`, `/videos/`, share links, `fb.watch`, mobile).
- [x] Video page: the Bible passage in a scrolling panel beside a Reel (wide screens) or under the video,
      with a tab per passage. Text from the Free Use Bible API (bible.helloao.org), a second API next to bible-api.com.
- [ ] Optional: let the admin choose the translation from the admin pages (today: the `PASSAGE_TRANSLATION` env var).

### 6.3 Add / edit videos
- [x] Form fields: book, chapter, verse range (**several passages per video**, with add/remove rows),
      subject, tags, presenter, featured.
- [x] A validation error while editing drops the hidden `id`, so the next save
      **creates a duplicate**. Keep the `id` on error.
- [x] The URL check used to reject links from the Facebook app (`fb.watch/…`, `m.facebook.com/…`). Now accepted and tidied.
- [x] Tag entry: replace the single-value `<datalist>` with an input that suggests each comma-separated tag.
- [x] Admin screens to manage subjects and tags (add, rename, merge, delete with usage count).
- [ ] Admin screen to set the verse/message of the day for a given date (writes `votd.json` `dates`).
- [x] Write a timestamped backup of `videos.json` on every admin save (keep the last N).
- [x] Admin video list: search and filter (reuse `lib/filter.js`).

### 6.4 Presenter information
- [x] New `data/presenters.json`:
      `[{ "id": 1, "name": "…", "title": "…", "bio": "…", "photo": "/img/presenters/1.jpg", "links": { "facebook": "…" } }]`
      (a list allows guest speakers later. A one-person site just has one entry.)
- [x] Public **About / Presenter** page with photo, bio and links.
- [x] Show the presenter on video cards. Add a "filter by presenter" option on `/videos`.
- [x] Admin screen to edit presenter info and upload a photo.

---

## Week 7 — Bulk import, testing, deployment

### 7.1 Bulk video import
- [ ] **Import from CSV:** columns `facebook_url, title, description, subject, presenter, tags, scripture`,
      where `scripture` is written text like `John 3:16-21; Ps 46:1` (`scripture.parse()` already handles this).
- [ ] Preview screen before saving: one row per video, showing errors (invalid reference,
      unknown subject, duplicate URL) and any new subjects or tags that will be created.
- [ ] `status: "draft" | "published"` on videos so imported items stay hidden until reviewed.
- [ ] Back up `videos.json` before every import. Add an "undo last import" button.

### 7.2 Testing
- [x] Unit and route tests with `node --test` (scripture, filters, verse of the day, store, migration, pages, admin save).
- [x] Tests for the Week 6 work: login lockout, CSRF, presenter pages, passage panel (`test/admin.test.js`, `test/units6.test.js`, `test/passage.test.js`).
- [ ] Manual checklist: phone layout, Facebook embeds (public video vs. private), VOTD and passage fallbacks when an API is down.

### 7.3 Deployment
- [ ] **Redeploying a zip can overwrite `data/videos.json`** and lose content added through the admin.
      Point `DATA_DIR` (supported now) at a folder outside the app, or never include `data/videos.json` in the zip.
- [ ] Set production env vars: `NODE_ENV=production`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, optional `PASSAGE_TRANSLATION`, `DATA_DIR`, `SITE_TIMEZONE`.
- [ ] HTTPS on the domain (needed for the `Secure` cookie).
- [ ] Write a step-by-step deploy and backup guide (GoDaddy Node.js hosting from GitHub; see "Deploy").
- [x] Support vertical videos and reels in embeds (not just a fixed 560×314). Done in Week 6.
- [ ] Remove the sample video and seed the real subjects, tags and presenter.
- [ ] Smoke test on the live site, then do the first real backup.
