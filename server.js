/*
 * Ministry Video Site — Express, JSON storage, no build step.
 * Env vars (set in the host's Node.js app settings, or a .env file):
 *   ADMIN_PASSWORD_HASH  — output of: node hash-password.js "your passphrase"
 *   SESSION_SECRET       — any long random string
 *   PORT                 — optional (the host usually sets this)
 *   DATA_DIR             — optional folder for videos/subjects/tags/votd JSON (default ./data)
 *   SITE_TIMEZONE        — optional, overrides votd.json "timezone" (e.g. America/Chicago)
 */
'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createScripture } = require('./lib/scripture');
const { createStore } = require('./lib/store');
const { migrate, needsMigration, slugify, titleCase, facebookVideoId } = require('./lib/migrate');
const { createFilter } = require('./lib/filter');
const { createVotd } = require('./lib/votd');
const V = require('./views');

const ROOT = __dirname;

// ---------- tiny .env loader (no dependency) ----------
function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch (_) {}
}

// ---------- auth: scrypt hash ----------
function verifyPassword(password, stored) {
  // stored format: scrypt$N$r$p$salt_hex$hash_hex
  try {
    const [, N, r, p, salt, hash] = stored.split('$');
    const test = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64,
      { N: +N, r: +r, p: +p }).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(test), Buffer.from(hash));
  } catch (_) { return false; }
}

function createApp(opts = {}) {
  const dataDir = opts.dataDir || process.env.DATA_DIR || path.join(ROOT, 'data');
  const store = createStore(dataDir);
  // books.json is reference data that ships with the code, so it always comes from the app folder.
  const books = createStore(path.join(ROOT, 'data')).load('books.json');
  const scripture = createScripture(books);

  // ---------- data (fails loudly on a corrupt file) ----------
  let videos = store.load('videos.json', []);
  let subjects = store.load('subjects.json', []);
  let tags = store.load('tags.json', []);
  if (needsMigration(videos, tags)) {
    const r = migrate(videos, tags, scripture);
    const b1 = store.backup('videos.json'), b2 = store.backup('tags.json');
    store.save('videos.json', r.videos);
    store.save('tags.json', r.tags);
    videos = r.videos; tags = r.tags;
    if (!opts.quiet) console.log(`Migrated data to v2 format (backups: ${[b1, b2].filter(Boolean).map(p => path.basename(p)).join(', ')})`);
  }

  const filter = createFilter({ scripture, getSubjects: () => subjects, getTags: () => tags });
  const votd = createVotd({ store, scripture, getVideos: () => videos, now: opts.now });

  // ---------- view helpers ----------
  /** A video plus display fields; nothing derived is ever stored. */
  const decorate = v => v && ({
    ...v,
    refs: (v.scriptures || []).map(r => ({ ...r, label: scripture.format(r) })),
    subject: subjects.find(s => s.id === v.subject_id) || null,
    tagObjs: (v.tags || []).map(slug => tags.find(t => t.slug === slug) || { slug, name: slug })
  });
  const byScriptureDesc = (a, b) => scripture.sortKey((b.scriptures || [])[0]) - scripture.sortKey((a.scriptures || [])[0]);

  // ---------- session cookie (signed, HttpOnly) ----------
  const SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
  const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
  function makeSession() {
    const body = `admin.${Date.now() + 7 * 24 * 3600 * 1000}`;
    return `${body}.${sign(body)}`;
  }
  function checkSession(cookie) {
    if (!cookie) return false;
    const parts = cookie.split('.');
    if (parts.length !== 3) return false;
    const [, exp, sig] = parts;
    if (sign(`admin.${exp}`) !== sig) return false;
    return +exp > Date.now();
  }

  // ---------- login rate limiting ----------
  // 5 failed attempts per IP -> 15 minute lockout; 1s delay on every attempt.
  const attempts = new Map();
  const checkLock = ip => {
    const a = attempts.get(ip);
    return a && a.lockedUntil > Date.now() ? Math.ceil((a.lockedUntil - Date.now()) / 60000) : 0;
  };
  const recordFail = ip => {
    const a = attempts.get(ip) || { fails: 0, lockedUntil: 0 };
    if (++a.fails >= 5) { a.lockedUntil = Date.now() + 15 * 60 * 1000; a.fails = 0; }
    attempts.set(ip, a);
  };

  // ---------- app ----------
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(express.static(path.join(ROOT, 'public')));

  const requireAdmin = (req, res, next) => {
    const c = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith('session='));
    if (checkSession(c && c.slice(8))) return next();
    res.redirect('/login');
  };
  /** Today's scheduled verse for the page (the browser fetches its text). */
  const today = () => {
    const day = votd.get();
    return { ...day, video: decorate(day.video) };
  };

  // ---------- public routes ----------
  app.get('/', (req, res) => {
    const featured = videos.find(v => v.featured)
      || [...videos].sort((a, b) => (b.published_at || 0) - (a.published_at || 0))[0];
    res.send(V.home({ votd: today(), featured: decorate(featured), subjects, total: videos.length }));
  });

  /** GET /api/votd: today's scheduled verse as JSON (reference, translation, message, related video). */
  app.get('/api/votd', (req, res) => {
    const { video, refs, ...day } = votd.get(); // eslint-disable-line no-unused-vars
    res.json({ ...day, video: video ? { id: video.id, title: video.title, url: `/videos/${video.id}` } : null });
  });

  app.get('/videos', (req, res) => {
    const f = filter.parseQuery(req.query);
    const r = filter.apply(videos, f);
    res.send(V.videoList({
      ...r, list: r.list.map(decorate), books, subjects, tags, filters: f, votd: today(),
      chips: filter.activeChips(f), url: over => filter.url(f, over),
      searchLabel: r.searchRefs && f.q ? r.searchRefs.map(x => x.chapter_start ? scripture.format(x) : scripture.byId.get(x.book_id).name).join('; ') : ''
    }));
  });

  app.get('/videos/:id(\\d+)', (req, res, next) => {
    const v = videos.find(x => x.id === +req.params.id);
    if (!v) return next();
    res.send(V.videoDetail({ video: decorate(v) }));
  });

  app.get('/books', (req, res) => {
    const c = filter.counts(videos);
    res.send(V.bookIndex({ books, counts: c.book }));
  });
  app.get('/books/:id', (req, res, next) => {
    const book = scripture.byId.get(+req.params.id) || scripture.findBook(req.params.id);
    if (!book) return next();
    const c = filter.counts(videos);
    res.send(V.bookDetail({ book, total: c.book.get(book.id) || 0, chapterCounts: c.chapter }));
  });
  app.get('/tags', (req, res) => {
    res.send(V.tagIndex({ tags, counts: filter.tagCounts(videos) }));
  });

  // ---------- auth routes ----------
  app.get('/login', (req, res) => res.send(V.login({ error: null, lock: 0 })));
  app.post('/login', (req, res) => {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '?';
    setTimeout(() => { // 1s delay blunts rapid guessing
      const lock = checkLock(ip);
      if (lock > 0) return res.send(V.login({ error: null, lock }));
      const stored = process.env.ADMIN_PASSWORD_HASH || '';
      if (stored && verifyPassword(req.body.password || '', stored)) {
        attempts.delete(ip);
        res.setHeader('Set-Cookie', `session=${makeSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);
        return res.redirect('/admin');
      }
      recordFail(ip);
      res.status(401).send(V.login({ error: 'Incorrect passphrase.', lock: checkLock(ip) }));
    }, opts.loginDelayMs ?? 1000);
  });
  app.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.redirect('/');
  });

  // ---------- admin routes ----------
  // (Single-passage form for now; the multi-passage editor and other admin fixes are Week 6.)
  const adminCtx = extra => ({
    videos: [...videos].sort(byScriptureDesc).map(decorate), subjects, tags, books, edit: null, ...extra
  });
  app.get('/admin', requireAdmin, (req, res) => res.send(V.admin(adminCtx())));
  app.get('/admin/videos/:id/edit', requireAdmin, (req, res) => {
    res.send(V.admin(adminCtx({ edit: videos.find(v => v.id === +req.params.id) || null })));
  });
  app.post('/admin/videos', requireAdmin, (req, res) => {
    const b = req.body;
    const existing = b.id ? videos.find(v => v.id === +b.id) : null;
    const primary = scripture.normalize({
      book_id: b.book, chapter_start: b.chapter_start, verse_start: b.verse_start,
      chapter_end: b.chapter_end, verse_end: b.verse_end
    });
    const tagNames = String(b.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    const now = Date.now();
    const rec = {
      ...(existing || {}),
      id: existing ? existing.id : videos.reduce((m, v) => Math.max(m, v.id), 0) + 1,
      title: String(b.title || '').trim(),
      description: String(b.description || '').trim(),
      facebook_url: String(b.facebook_url || '').trim(),
      subject_id: +b.subject || null,
      tags: [...new Set(tagNames.map(slugify).filter(Boolean))],
      // keep any extra passages already on the record; the form edits the first one
      scriptures: [primary, ...((existing && existing.scriptures) || []).slice(1)],
      featured: b.featured === 'on',
      published_at: existing ? existing.published_at : now,
      updated_at: now
    };
    rec.facebook_video_id = facebookVideoId(rec.facebook_url);
    rec.presenter_id = rec.presenter_id ?? null;
    const err = !rec.title ? 'Title is required'
      : !/^https:\/\/(www\.)?facebook\.com\//.test(rec.facebook_url) ? 'URL must be a facebook.com video link'
      : scripture.validate(primary);
    if (err) return res.status(400).send(V.admin(adminCtx({ error: err, draft: rec })));

    // new tags get added to tags.json with the name as typed
    let tagsChanged = false;
    for (const name of tagNames) {
      const slug = slugify(name);
      if (slug && !tags.some(t => t.slug === slug)) {
        tags.push({ slug, name: /[A-Z]/.test(name) ? name : titleCase(slug) });
        tagsChanged = true;
      }
    }
    if (tagsChanged) store.save('tags.json', tags);

    const idx = videos.findIndex(v => v.id === rec.id);
    if (idx >= 0) videos[idx] = rec; else videos.push(rec);
    if (rec.featured) for (const v of videos) if (v.id !== rec.id) v.featured = false;
    store.save('videos.json', videos);
    res.redirect('/admin');
  });
  app.post('/admin/videos/:id/delete', requireAdmin, (req, res) => {
    videos = videos.filter(v => v.id !== +req.params.id);
    store.save('videos.json', videos);
    res.redirect('/admin');
  });
  app.post('/admin/videos/:id/feature', requireAdmin, (req, res) => {
    const v = videos.find(x => x.id === +req.params.id);
    if (v) {
      const on = !v.featured;
      for (const x of videos) x.featured = false;
      v.featured = on;
      store.save('videos.json', videos);
    }
    res.redirect('/admin');
  });

  app.use((req, res) => res.status(404).send(V.notFound()));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    res.status(500).send(V.notFound('Something went wrong. Please try again.'));
  });

  return app;
}

module.exports = { createApp };

if (require.main === module) {
  loadEnv();
  const PORT = process.env.PORT || 3000;
  createApp().listen(PORT, () => console.log(`Ministry site running on port ${PORT}`));
}
