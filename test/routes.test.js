'use strict';
// End-to-end test: start the app on a random port against a temp data folder.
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
const cardTitles = html => [...html.matchAll(/<h3><a class="card-link" href="\/videos\/\d+">([^<]+)<\/a><\/h3>/g)].map(m => m[1]);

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
  assert.doesNotMatch(html, /<iframe/, "list pages show preview tiles, not players");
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

// Admin screens (login, add/edit, subjects, tags, presenter) are in admin.test.js.

test('a corrupt videos.json stops the app from starting (no silent data loss)', () => {
  const dir = makeDataDir({ 'videos.json': '[{oops' });
  assert.throws(() => createApp({ dataDir: dir, quiet: true }), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'videos.json'), 'utf8'), '[{oops', 'file left untouched');
});

test('every response has security headers and no X-Powered-By', async () => {
  const { headers } = await get('/');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.match(headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(headers.get('x-powered-by'), null);
});

test('video player: responsive embed plus a "Watch on Facebook" link; reels are vertical', async () => {
  const { html } = await get('/videos/2');
  assert.match(html, /<div class="player">\s*<iframe src="https:\/\/www\.facebook\.com\/plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Fwatch%2F%3Fv%3D3/);
  assert.match(html, /<a class="fb-btn" href="https:\/\/www\.facebook\.com\/watch\/\?v=3" target="_blank" rel="noopener">Watch on Facebook ↗<\/a>/);
  assert.match(html, /<h1>God so loved<\/h1>/);
});

test('/about shows the presenter (placeholder until edited in admin)', async () => {
  const { status, html } = await get('/about');
  assert.equal(status, 200);
  assert.match(html, /<h1>Alyona Chase<\/h1>/);
  assert.match(html, /Background coming soon/);
  assert.match(html, /7 video teachings/);
  assert.match((await get('/')).html, /<a href="\/about">About<\/a>/);
});

test('admin pages use admin.js and data-confirm instead of inline handlers', async () => {
  const js = await get('/js/admin.js');
  assert.equal(js.status, 200);
  assert.doesNotMatch(js.html, /innerHTML/);
});

test('video cards open the video page: preview tile and a card-wide link, no embedded player', async () => {
  const { html } = await get('/videos');
  const card = html.match(/<article class="video-card card" id="video-1"[\s\S]*?<\/article>/)[0];
  assert.match(card, /<div class="poster" aria-hidden="true">/);
  assert.match(card, /<span class="poster-ref">John 3:1–21<\/span>/);
  assert.match(card, /<a class="card-link" href="\/videos\/1">Born again<\/a>/);
  assert.doesNotMatch(card, /<iframe/);
  assert.doesNotMatch(html, /data-fb-player/, 'no Facebook players load on the list page');
  // the video page still has the player and the passage panel
  const detail = (await get('/videos/1')).html;
  assert.match(detail, /data-fb-player/);
  assert.match(detail, /data-passage-panel/);
});
