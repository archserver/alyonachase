/*
 * Ministry Video Site — Express, JSON storage, no build step.
 * Env vars (set in the host's Secrets / environment settings, or a local .env file):
 *   ADMIN_PASSWORD_HASH  — output of: node hash-password.js "your passphrase"   (required in production)
 *   SESSION_SECRET       — at least 32 random characters                       (required in production)
 *   NODE_ENV             — "production" on the live site (secure cookies, proxy trust, startup checks)
 *   PORT                 — optional (the host usually sets this)
 *   DATA_DIR             — optional folder for videos/subjects/tags/presenters/votd JSON (default ./data)
 *   SITE_TIMEZONE        — optional, overrides votd.json "timezone" (e.g. America/Chicago)
 *   PASSAGE_TRANSLATION  — optional Bible translation for the passage panel on video pages
 *                          (a bible.helloao.org id: BSB (default), eng_kjv, ENGWEBP, …)
 */
'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createScripture } = require('./lib/scripture');
const { createStore } = require('./lib/store');
const { createFilter } = require('./lib/filter');
const { createVotd } = require('./lib/votd');
const { createPassageService } = require('./lib/passage');
const { resolveSecret, createSessions, createLoginLimiter, securityHeaders, getCookie } = require('./lib/security');
const { parseFacebookUrl, isVerticalUrl } = require('./lib/facebook-url');
const T = require('./lib/taxonomy');
const { slugify, titleCase } = T;
const P = require('./lib/presenters');
const V = require('./views');

const ROOT = __dirname;
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

// .env loader (no dependency)
function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch (_) { /* no .env file: settings come from the host */ }
}

// auth: scrypt hash
function verifyPassword(password, stored) {
  // stored format: scrypt$N$r$p$salt_hex$hash_hex
  try {
    const [, N, r, p, salt, hash] = stored.split('$');
    const test = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64,
      { N: +N, r: +r, p: +p }).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(test), Buffer.from(hash));
  } catch (_) { return false; }
}

/**
 * @param {object} [opts]
 * @param {string} [opts.dataDir]
 * @param {() => Date} [opts.now]
 * @param {boolean} [opts.quiet]
 * @param {number} [opts.loginDelayMs]
 * @param {object} [opts.env]          defaults to process.env (tests pass their own)
 * @param {Function} [opts.fetchFn]     fetch used for the Bible passage API (tests pass a fake)
 */
function createApp(opts = {}) {
  const env = opts.env || process.env;
  const production = env.NODE_ENV === 'production';
  const secret = resolveSecret(env); // throws in production if secrets are missing
  const dataDir = opts.dataDir || env.DATA_DIR || path.join(ROOT, 'data');
  const store = createStore(dataDir);
  // books.json is reference data that ships with the code, so it always comes from the app folder.
  const books = createStore(path.join(ROOT, 'data')).load('books.json');
  const scripture = createScripture(books);
  const nowMs = () => (opts.now ? opts.now().getTime() : Date.now());

  // data
  let videos = store.load('videos.json', []);
  let subjects = store.load('subjects.json', []);
  let tags = store.load('tags.json', []);
  let presenters = store.load('presenters.json', [P.PLACEHOLDER]);
  const settings = store.load('settings.json', { session_version: 1 });

  /** Back up the current file, then save. Used for every admin change. */
  const persist = (name, value) => { store.backup(name); store.save(name, value); };

  const filter = createFilter({ scripture, getSubjects: () => subjects, getTags: () => tags, getPresenters: () => presenters });
  const votd = createVotd({ store, scripture, getVideos: () => videos, now: opts.now });
  const passages = createPassageService({ scripture, translation: env.PASSAGE_TRANSLATION || undefined, fetchFn: opts.fetchFn });

  // view helpers
  /** A video plus display fields; nothing derived is ever stored. */
  const decorate = v => v && ({
    ...v,
    refs: (v.scriptures || []).map(r => ({ ...r, label: scripture.format(r) })),
    subject: subjects.find(s => s.id === v.subject_id) || null,
    presenter: presenters.find(p => p.id === filter.presenterOf(v)) || null,
    vertical: v.vertical ?? isVerticalUrl(v.facebook_url),
    tagObjs: (v.tags || []).map(slug => tags.find(t => t.slug === slug) || { slug, name: slug })
  });
  const withYears = p => ({ ...p, years: P.yearsSince(p.pastor_since, nowMs()) });

  // sessions, CSRF, login lockout (lib/security.js)
  const sessions = createSessions({ secret, getVersion: () => settings.session_version });
  const limiter = createLoginLimiter();
  const cookie = (value, maxAge) =>
    `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${production ? '; Secure' : ''}`;

  // app
  const app = express();
  app.disable('x-powered-by'); // remove server software identification
  // Behind the host's proxy, req.ip is the visitor's address as the proxy saw it. Without a
  // proxy, X-Forwarded-For is ignored (a visitor could fake it to dodge the login lockout).
  app.set('trust proxy', opts.trustProxy ?? (production ? 1 : false));
  app.use(securityHeaders);
  app.use(express.urlencoded({ extended: true, limit: '200kb' }));
  app.use(express.static(path.join(ROOT, 'public')));
  app.use('/uploads', express.static(path.join(dataDir, 'uploads'), { index: false }));

  /** Admin pages: a valid session, or off to the login page (API calls get a 401). */
  const requireAdmin = (req, res, next) => {
    const value = getCookie(req, 'session');
    if (sessions.check(value)) {
      req.session = value;
      res.locals.csrf = sessions.csrfToken(value);
      return next();
    }
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Please log in again.' });
    res.redirect('/login');
  };
  /** Every admin change must carry the CSRF token (form field or X-CSRF-Token header). */
  const requireCsrf = (req, res, next) => {
    const token = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (sessions.checkCsrf(req.session, token)) return next();
    if (req.get('x-csrf-token') !== undefined || !req.is('application/x-www-form-urlencoded')) {
      return res.status(403).json({ error: 'Your session changed. Reload the page and try again.' });
    }
    res.status(403).send(V.notFound('Your session changed. Go back, reload the page and try again.'));
  };
  const adminPost = [requireAdmin, requireCsrf];

  /** Today's scheduled verse for the page (the browser fetches text). */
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

  /**
   * GET /api/videos/:id/passages: the Bible text for each of a video's passages, for the
   * scrolling panel beside/under the player (public/js/passage.js). One failed passage
   * doesn't spoil the others: it comes back as { label, error }.
   */
  app.get('/api/videos/:id(\\d+)/passages', async (req, res) => {
    const video = videos.find(v => v.id === +req.params.id);
    if (!video) return res.status(404).json({ error: 'No such video.' });
    const results = await Promise.allSettled((video.scriptures || []).map(r => passages.getPassage(r)));
    const list = results.map((r, i) => (r.status === 'fulfilled' ? r.value
      : { label: scripture.format(video.scriptures[i]), error: r.reason.message || 'Unavailable.' }));
    const failed = list.length && list.every(p => p.error);
    if (!failed) res.set('Cache-Control', 'public, max-age=3600');
    res.status(failed ? 502 : 200).json({ passages: list });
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
      ...r, list: r.list.map(decorate), books, subjects, tags, presenters, filters: f, votd: today(),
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

  /** About the presenter(s): photo, background, education, years as pastor. */
  app.get('/about', (req, res) => {
    const counts = new Map();
    for (const v of videos) counts.set(filter.presenterOf(v), (counts.get(filter.presenterOf(v)) || 0) + 1);
    res.send(V.about({ presenters: presenters.map(withYears), counts }));
  });

  // ---------- auth routes ----------
  app.get('/login', (req, res) => {
    if (sessions.check(getCookie(req, 'session'))) return res.redirect('/admin');
    res.send(V.login({ error: null, lock: 0 }));
  });
  app.post('/login', (req, res) => {
    const ip = req.ip || '?';
    setTimeout(() => { // 1s delay blunts rapid guessing
      const lock = limiter.lockedMinutes(ip);
      if (lock > 0) return res.status(429).send(V.login({ error: null, lock }));
      const stored = env.ADMIN_PASSWORD_HASH || '';
      if (stored && verifyPassword(req.body.password || '', stored)) {
        limiter.succeed(ip);
        res.setHeader('Set-Cookie', cookie(sessions.make(), sessions.maxAgeSeconds));
        return res.redirect('/admin');
      }
      limiter.fail(ip);
      const nowLocked = limiter.lockedMinutes(ip);
      res.status(nowLocked ? 429 : 401).send(V.login({ error: 'Incorrect passphrase.', lock: nowLocked }));
    }, opts.loginDelayMs ?? 1000);
  });
  /** Logging out ends every admin session (all devices) by bumping the session version. */
  app.post('/logout', (req, res) => {
    const value = getCookie(req, 'session');
    if (sessions.check(value) && sessions.checkCsrf(value, req.body._csrf)) {
      settings.session_version = (settings.session_version || 1) + 1;
      store.save('settings.json', settings);
    }
    res.setHeader('Set-Cookie', cookie('', 0));
    res.redirect('/');
  });

  // ---------- admin: videos ----------
  /** Shared by every admin page: which nav link is current, and the presenter link. */
  const adminBase = req => ({ path: req.path, presenterId: (presenters[0] || {}).id ?? null });
  /** Everything the video admin page needs. `extra` can set edit/draft/error. */
  function adminVideosCtx(req, res, extra = {}) {
    const f = filter.parseQuery({ q: req.query.q, subject: req.query.subject, presenter: req.query.presenter, tag: req.query.tag, sort: req.query.sort || 'newest', page: req.query.page });
    const r = filter.apply(videos, f);
    const listUrl = over => {
      const m = { ...f, ...over };
      const p = new URLSearchParams();
      if (m.q) p.set('q', m.q);
      if (m.subject) p.set('subject', m.subject);
      if (m.sort && m.sort !== 'newest') p.set('sort', m.sort);
      if (m.page > 1) p.set('page', m.page);
      return '/admin' + (p.toString() ? '?' + p : '');
    };
    return {
      ...adminBase(req), csrf: res.locals.csrf, books, subjects, tags, presenters,
      list: r.list.map(decorate), total: r.total, all: videos.length, page: r.page, pages: r.pages, filters: f, url: listUrl,
      edit: null, draft: null, error: null, ...extra
    };
  }
  app.get('/admin', requireAdmin, (req, res) => res.send(V.admin(adminVideosCtx(req, res))));
  app.get('/admin/videos/:id(\\d+)/edit', requireAdmin, (req, res, next) => {
    const edit = videos.find(v => v.id === +req.params.id);
    if (!edit) return next();
    res.send(V.admin(adminVideosCtx(req, res, { edit })));
  });

  app.post('/admin/videos', adminPost, (req, res) => {
    const b = req.body;
    const existing = b.id ? videos.find(v => v.id === +b.id) : null;
    if (b.id && !existing) return res.status(404).send(V.notFound('That video was deleted. Go back to the admin page.'));
    const fb = parseFacebookUrl(b.facebook_url);
    const passages = Object.values(b.scriptures || {})
      .filter(r => r && typeof r === 'object' && r.book)
      .map(r => scripture.normalize({
        book_id: r.book, chapter_start: r.chapter_start, verse_start: r.verse_start, chapter_end: r.chapter_end, verse_end: r.verse_end
      }));
    const tagNames = String(b.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    const now = nowMs();
    const rec = {
      ...(existing || {}),
      id: existing ? existing.id : videos.reduce((m, v) => Math.max(m, v.id), 0) + 1,
      title: String(b.title || '').trim().slice(0, 200),
      description: String(b.description || '').trim().slice(0, 5000),
      facebook_url: fb.error ? String(b.facebook_url || '').trim() : fb.url,
      facebook_video_id: fb.error ? null : fb.id,
      presenter_id: presenters.some(p => p.id === +b.presenter) ? +b.presenter : (presenters[0] || {}).id ?? null,
      subject_id: +b.subject || null,
      tags: [...new Set(tagNames.map(slugify).filter(Boolean))],
      scriptures: passages,
      vertical: b.vertical === 'on',
      featured: b.featured === 'on',
      published_at: existing ? existing.published_at : now,
      updated_at: now
    };

    let err = !rec.title ? 'Title is required.'
      : fb.error ? fb.error
      : !subjects.some(s => s.id === rec.subject_id) ? 'Choose a subject.'
      : !passages.length ? 'Add at least one Bible passage.'
      : passages.map((p, i) => { const e = scripture.validate(p); return e && (passages.length > 1 ? `Passage ${i + 1}: ${e}` : e); }).find(Boolean) || null;
    // New tags get added to tags.json with the name as typed (checked like the Tags screen).
    const newTags = [];
    if (!err) {
      try {
        for (const name of tagNames) {
          const slug = slugify(name);
          if (slug && !tags.some(t => t.slug === slug) && !newTags.some(t => t.slug === slug)) {
            const clean = T.cleanName(name, 'Tag');
            newTags.push({ slug, name: /[A-Z]/.test(clean) ? clean : titleCase(slug) });
          }
        }
      } catch (e) { err = e.message; }
    }
    // Keep the record's id on error, so fixing the problem saves the same video (no duplicate).
    if (err) return res.status(400).send(V.admin(adminVideosCtx(req, res, { error: err, edit: existing, draft: rec })));

    if (newTags.length) { tags = [...tags, ...newTags]; persist('tags.json', tags); }
    const idx = videos.findIndex(v => v.id === rec.id);
    if (idx >= 0) videos[idx] = rec; else videos.push(rec);
    if (rec.featured) for (const v of videos) if (v.id !== rec.id) v.featured = false;
    persist('videos.json', videos);
    res.redirect('/admin');
  });
  app.post('/admin/videos/:id(\\d+)/delete', adminPost, (req, res) => {
    videos = videos.filter(v => v.id !== +req.params.id);
    persist('videos.json', videos);
    res.redirect('/admin');
  });
  app.post('/admin/videos/:id(\\d+)/feature', adminPost, (req, res) => {
    const v = videos.find(x => x.id === +req.params.id);
    if (v) {
      const on = !v.featured;
      for (const x of videos) x.featured = false;
      v.featured = on;
      persist('videos.json', videos);
    }
    res.redirect('/admin');
  });

  /** Tag names for the tag-entry suggestions in public/js/admin.js. */
  app.get('/api/admin/tags', requireAdmin, (req, res) => res.json(tags.map(t => ({ slug: t.slug, name: t.name }))));

  // ---------- admin: subjects and tags ----------
  const subjectCounts = () => videos.reduce((m, v) => m.set(v.subject_id, (m.get(v.subject_id) || 0) + 1), new Map());
  const taxonomyPage = (req, res, kind, error = null, status = 200) => res.status(status).send(V.adminTaxonomy({
    ...adminBase(req), csrf: res.locals.csrf, kind, error,
    items: kind === 'subjects' ? subjects.map(s => ({ key: s.id, name: s.name })) : tags.map(t => ({ key: t.slug, name: t.name })),
    counts: kind === 'subjects' ? subjectCounts() : filter.tagCounts(videos)
  }));
  /** Run a taxonomy change; on a TaxonomyError show it on the page instead of saving. */
  const taxonomyAction = (kind, change) => (req, res) => {
    try {
      change(req);
      res.redirect(`/admin/${kind}`);
    } catch (e) {
      if (!(e instanceof T.TaxonomyError)) throw e;
      taxonomyPage(req, res, kind, e.message, 400);
    }
  };
  app.get('/admin/subjects', requireAdmin, (req, res) => taxonomyPage(req, res, 'subjects'));
  app.post('/admin/subjects', adminPost, taxonomyAction('subjects', req => {
    subjects = T.addSubject(subjects, req.body.name).subjects;
    persist('subjects.json', subjects);
  }));
  app.post('/admin/subjects/:id(\\d+)/rename', adminPost, taxonomyAction('subjects', req => {
    subjects = T.renameSubject(subjects, +req.params.id, req.body.name).subjects;
    persist('subjects.json', subjects);
  }));
  app.post('/admin/subjects/:id(\\d+)/delete', adminPost, taxonomyAction('subjects', req => {
    const r = T.deleteSubject(subjects, videos, +req.params.id, +req.body.replacement || null);
    if (r.moved) { videos = r.videos; persist('videos.json', videos); }
    subjects = r.subjects;
    persist('subjects.json', subjects);
  }));
  app.get('/admin/tags', requireAdmin, (req, res) => taxonomyPage(req, res, 'tags'));
  app.post('/admin/tags', adminPost, taxonomyAction('tags', req => {
    tags = T.addTag(tags, req.body.name).tags;
    persist('tags.json', tags);
  }));
  app.post('/admin/tags/:slug([a-z0-9-]+)/rename', adminPost, taxonomyAction('tags', req => {
    tags = T.renameTag(tags, req.params.slug, req.body.name).tags;
    persist('tags.json', tags);
  }));
  app.post('/admin/tags/:slug([a-z0-9-]+)/delete', adminPost, taxonomyAction('tags', req => {
    const r = T.deleteTag(tags, videos, req.params.slug, req.body.replacement || null);
    if (r.moved) { videos = r.videos; persist('videos.json', videos); }
    tags = r.tags;
    persist('tags.json', tags);
  }));

  // ---------- admin: presenter ----------
  const findPresenter = id => presenters.find(p => p.id === +id);
  app.get('/admin/presenters/:id(\\d+)', requireAdmin, (req, res, next) => {
    const p = findPresenter(req.params.id);
    if (!p) return next();
    res.send(V.adminPresenter({ ...adminBase(req), csrf: res.locals.csrf, presenter: p, saved: req.query.saved === '1' }));
  });
  app.post('/admin/presenters/:id(\\d+)', adminPost, (req, res, next) => {
    const p = findPresenter(req.params.id);
    if (!p) return next();
    let updated;
    try { updated = P.cleanPresenter(req.body, p, nowMs()); } catch (e) {
      if (!(e instanceof P.PresenterError)) throw e;
      return res.status(400).send(V.adminPresenter({ ...adminBase(req), csrf: res.locals.csrf, presenter: { ...p, ...req.body, education: Object.values(req.body.education || {}) }, error: e.message }));
    }
    presenters = presenters.map(x => (x.id === p.id ? updated : x));
    persist('presenters.json', presenters);
    res.redirect(`/admin/presenters/${p.id}?saved=1`);
  });
  /** Photo upload: the raw image file is the request body (sent by fetch in admin.js). */
  app.post('/admin/presenters/:id(\\d+)/photo', adminPost,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: PHOTO_MAX_BYTES }),
    (req, res) => {
      const p = findPresenter(req.params.id);
      if (!p) return res.status(404).json({ error: 'No such presenter.' });
      const ext = P.imageType(req.body);
      if (!ext) return res.status(415).json({ error: 'The photo must be a JPEG, PNG or WebP image.' });
      const dir = path.join(dataDir, 'uploads');
      fs.mkdirSync(dir, { recursive: true });
      const name = `presenter-${p.id}-${nowMs()}.${ext}`;
      fs.writeFileSync(path.join(dir, name), req.body);
      // remove the previous photo, if it was one we uploaded
      const old = /^\/uploads\/(presenter-\d+-\d+\.(?:jpg|png|webp))$/.exec(p.photo || '');
      if (old) fs.rm(path.join(dir, old[1]), { force: true }, () => {});
      presenters = presenters.map(x => (x.id === p.id ? { ...x, photo: `/uploads/${name}` } : x));
      persist('presenters.json', presenters);
      res.json({ photo: `/uploads/${name}` });
    });

  app.use((req, res) => res.status(404).send(V.notFound()));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.too.large') {
      const msg = req.path.endsWith('/photo') ? 'The photo must be 2 MB or smaller.' : 'That form was too large.';
      return req.path.endsWith('/photo') ? res.status(413).json({ error: msg }) : res.status(413).send(V.notFound(msg));
    }
    if (err.status === 400) return res.status(400).send(V.notFound('That request could not be read. Please try again.'));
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
