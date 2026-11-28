'use strict';
// End-to-end: start the real app on a random port against a temp data folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeDataDir } = require('./helpers');
const { createApp } = require('../server');

let server, base, dataDir;
test.before(async () => {
  dataDir = makeDataDir();
  const app = createApp({ dataDir, quiet: true, loginDelayMs: 0 });
  await new Promise(r => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server && server.close());

const get = async p => {
  const res = await fetch(base + p, { redirect: 'manual' });
  return { status: res.status, html: await res.text(), headers: res.headers };
};
/** Titles of the video cards on a /videos page, in order. */
const cardTitles = html => [...html.matchAll(/<h3><a href="\/videos\/\d+">([^<]+)<\/a><\/h3>/g)].map(m => m[1]);

test('home page: VOTD, featured/latest video, subject links, nav', async () => {
  const { status, html } = await get('/');
  assert.equal(status, 200);
  assert.match(html, /Verse of the Day/);
  assert.match(html, /\(KJV\)/);
  assert.match(html, /href="\/videos\?subject=1"/);
  assert.match(html, /href="\/books"/);
  assert.match(html, /7 video teachings/);
});

test('VOTD card carries the verse in data-* attributes for the browser to fetch; no inline handlers', async () => {
  const { html } = await get('/');
  assert.match(html, /<section class="votd card" data-votd data-ref="[^"]+" data-translation="kjv" data-date="\d{4}-\d{2}-\d{2}"/);
  assert.match(html, /<script type="module" src="\/js\/main.js"><\/script>/);
  assert.doesNotMatch(html, /onclick=/);
  const js = await get('/js/votd.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
});

test('GET /api/votd returns today\'s scheduled verse as JSON', async () => {
  const res = await fetch(base + '/api/votd');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.match(j.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(j.ref && j.reference);
  assert.equal(j.translation, 'kjv');
  assert.ok(!('refs' in j));
  if (j.video) assert.match(j.video.url, /^\/videos\/\d+$/);
});

test('/videos shows scripture references on cards (ref_display bug fixed)', async () => {
  const { html } = await get('/videos');
  assert.equal(cardTitles(html).length, 7);
  assert.match(html, /John 3:1–21/);
  assert.match(html, /Psalm 23<\/a> · <a class="ref-chip" href="\/videos\?book=43&ch=10&vs=11">John 10:11/);
  assert.match(html, /loading="lazy"/);
  assert.doesNotMatch(html, /undefined|null/);
});

test('/videos filters by book, chapter, verse with overlap', async () => {
  assert.deepEqual(cardTitles((await get('/videos?book=43&ch=3&vs=16')).html), ['Born again', 'God so loved']);
  assert.deepEqual(cardTitles((await get('/videos?book=19')).html), ['Shepherd psalm']);
});

test('/videos filters by subject and tags (all/any), sorts, and shows removable chips', async () => {
  assert.deepEqual(cardTitles((await get('/videos?subject=2&sort=title')).html), ['Shepherd psalm', 'The Good Shepherd']);
  assert.deepEqual(cardTitles((await get('/videos?tag=comfort&tag=prayer')).html), ['Shepherd psalm']);
  const any = await get('/videos?tag=comfort&tag=prayer&match=any&sort=newest');
  assert.deepEqual(cardTitles(any.html), ['Shepherd psalm', 'The Good Shepherd', 'Armor of God']);
  assert.match(any.html, /class="chip active" href="\/videos\?tag=prayer&amp;sort=newest"[^>]*>#Comfort ✕/);
  assert.match(any.html, /Clear all/);
});

test('/videos filter form keeps the current selections and cascades chapters/verses', async () => {
  const { html } = await get('/videos?book=43&ch=3&vs=16');
  assert.match(html, /<option value="43" selected>John<\/option>/);
  assert.match(html, /<select name="ch" id="q-ch" data-blank="All" >/);          // enabled
  const chOptions = html.match(/<select name="ch"[\s\S]*?<\/select>/)[0].match(/<option[ >]/g).length;
  assert.equal(chOptions, 22, '"All" + John\'s 21 chapters');
  const vsOptions = html.match(/<select name="vs"[\s\S]*?<\/select>/)[0].match(/<option[ >]/g).length;
  assert.equal(vsOptions, 37, '"All" + John 3\'s 36 verses');
  assert.match(html, /<option selected>16<\/option>/);
});

test('/videos search understands typed references', async () => {
  const { html } = await get('/videos?q=' + encodeURIComponent('jn 3:16'));
  assert.deepEqual(cardTitles(html), ['Born again', 'God so loved']);
  assert.match(html, /Including videos covering <strong>John 3:16<\/strong>/);
});

test('/videos tolerates junk query params', async () => {
  const { status, html } = await get('/videos?book=abc&ch=-4&vs=x&subject=zz&tag=nope&sort=evil&page=-1&q=%3Cscript%3E');
  assert.equal(status, 200);
  assert.doesNotMatch(html, /<script>alert|value="<script>"/);
  assert.match(html, /&lt;script&gt;/);
});

test('/videos/:id detail page and 404s', async () => {
  const ok = await get('/videos/2');
  assert.equal(ok.status, 200);
  assert.match(ok.html, /God so loved/);
  assert.equal((await get('/videos/999')).status, 404);
  assert.equal((await get('/nope')).status, 404);
  assert.equal((await get('/books/999')).status, 404);
});

test('/books index with counts, /books/:id chapter grid', async () => {
  const idx = await get('/books');
  assert.equal(idx.status, 200);
  assert.match(idx.html, /Old Testament[\s\S]*New Testament/);
  assert.match(idx.html, /<a href="\/books\/43">John<\/a> <span class="count">4<\/span>/);
  const john = await get('/books/43');
  assert.match(john.html, /4 videos · 21 chapters/);
  assert.match(john.html, /<a class="ch-cell has" href="\/videos\?book=43&ch=3" title="2 videos">3<small>2<\/small><\/a>/);
  assert.match((await get('/books/romans')).html, /<h1>Romans<\/h1>/);
});

test('/tags index with counts', async () => {
  const { html } = await get('/tags');
  assert.match(html, /href="\/videos\?tag=comfort">#Comfort <span class="count">2<\/span>/);
});

test('admin still requires login', async () => {
  const r = await get('/admin');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/login');
});

test('admin: log in, add a video (v2 format), edit keeps extra passages, bad reference rejected', async () => {
  const crypto = require('crypto');
  const salt = crypto.randomBytes(16);
  process.env.ADMIN_PASSWORD_HASH = `scrypt$16384$8$1$${salt.toString('hex')}$${crypto.scryptSync('test pass 123', salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')}`;
  const dir = makeDataDir();
  const app = createApp({ dataDir: dir, quiet: true, loginDelayMs: 0 });
  const srv = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, body, cookie) => fetch(url + p, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(body),
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }
  });
  try {
    assert.equal((await post('/login', { password: 'wrong' })).status, 401);
    const login = await post('/login', { password: 'test pass 123' });
    assert.equal(login.status, 302);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const read = () => JSON.parse(fs.readFileSync(path.join(dir, 'videos.json'), 'utf8'));

    const add = await post('/admin/videos', {
      facebook_url: 'https://www.facebook.com/watch/?v=777', title: 'New one', description: '', subject: '2',
      book: '43', chapter_start: '3', verse_start: '16', chapter_end: '4', verse_end: '', tags: 'Hope, Holy Spirit'
    }, cookie);
    assert.equal(add.status, 302);
    const rec = read().find(v => v.title === 'New one');
    assert.deepEqual(rec.scriptures, [{ book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: 4, verse_end: 54 }]);
    assert.deepEqual(rec.tags, ['hope', 'holy-spirit']);
    assert.equal(rec.facebook_video_id, '777');
    assert.ok(!('subject_name' in rec));
    const tags = JSON.parse(fs.readFileSync(path.join(dir, 'tags.json'), 'utf8'));
    assert.deepEqual(tags.find(t => t.slug === 'holy-spirit'), { slug: 'holy-spirit', name: 'Holy Spirit' });

    // editing the "Shepherd psalm" video (Psalm 23 + John 10:11) changes passage 1, keeps passage 2
    const sp = read().find(v => v.title === 'Shepherd psalm');
    await post('/admin/videos', {
      id: String(sp.id), facebook_url: sp.facebook_url, title: 'Shepherd psalm', subject: '2',
      book: '19', chapter_start: '23', verse_start: '1', chapter_end: '', verse_end: '6', tags: 'comfort'
    }, cookie);
    const sp2 = read().find(v => v.id === sp.id);
    assert.equal(sp2.scriptures.length, 2);
    assert.deepEqual(sp2.scriptures[0], { book_id: 19, chapter_start: 23, verse_start: 1, chapter_end: null, verse_end: 6 });
    assert.equal(sp2.published_at, sp.published_at);

    const bad = await post('/admin/videos', {
      facebook_url: 'https://www.facebook.com/watch/?v=1', title: 'Bad', subject: '1', book: '43', chapter_start: '3', verse_start: '40'
    }, cookie);
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /John 3 has verses 1–36/);

    const page = await fetch(url + '/admin', { headers: { cookie } }).then(r => r.text());
    assert.match(page, /John 3:16–4:54/);
  } finally {
    srv.close();
    delete process.env.ADMIN_PASSWORD_HASH;
  }
});

test('old-format data is migrated on startup, with backups', async () => {
  const dir = makeDataDir({
    'videos.json': [{ id: 1, title: 'Old', facebook_url: 'https://www.facebook.com/watch/?v=5', subject_id: 1, subject_name: 'Faith',
      book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: null, verse_end: null, tags: ['faith'], featured: true, published_at: 1 }],
    'tags.json': ['hope']
  });
  createApp({ dataDir: dir, quiet: true });
  const vids = JSON.parse(fs.readFileSync(path.join(dir, 'videos.json'), 'utf8'));
  assert.ok(Array.isArray(vids[0].scriptures));
  assert.ok(!('subject_name' in vids[0]));
  const tags = JSON.parse(fs.readFileSync(path.join(dir, 'tags.json'), 'utf8'));
  assert.deepEqual(tags.map(t => t.slug), ['hope', 'faith']);
  assert.equal(fs.readdirSync(dir).filter(f => /backup/.test(f)).length, 2);
});

test('a corrupt videos.json stops the app from starting (no silent data loss)', () => {
  const dir = makeDataDir({ 'videos.json': '[{oops' });
  assert.throws(() => createApp({ dataDir: dir, quiet: true }), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'videos.json'), 'utf8'), '[{oops', 'file left untouched');
});
