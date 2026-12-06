'use strict';
// Admin end to end testing: login/lockout/logout, CSRF, video add/edit, subjects, tags, presenter,
// and photo upload. Each test gets its own app and temp data folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { makeDataDir } = require('./helpers');
const { createApp } = require('../server');

const PASS = 'test pass 123';
const salt = crypto.randomBytes(16);
const HASH = `scrypt$16384$8$1$${salt.toString('hex')}$${crypto.scryptSync(PASS, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')}`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

/** Start an app; returns helpers bound to it. Call close() when done. */
async function start({ env = {}, files } = {}) {
  const dir = makeDataDir(files);
  const app = createApp({ dataDir: dir, quiet: true, loginDelayMs: 0, env: { ADMIN_PASSWORD_HASH: HASH, ...env } });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const t = {
    dir, base,
    close: () => server.close(),
    read: name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')),
    get: (p, cookie) => fetch(base + p, { redirect: 'manual', headers: cookie ? { cookie } : {} }),
    async page(p, cookie) { const r = await t.get(p, cookie); return { status: r.status, html: await r.text() }; },
    post: (p, body, cookie) => fetch(base + p, {
      method: 'POST', redirect: 'manual', body: new URLSearchParams(body),
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }
    }),
    async login() {
      const r = await t.post('/login', { password: PASS });
      assert.equal(r.status, 302, 'login works');
      const cookie = r.headers.get('set-cookie').split(';')[0];
      const html = await (await t.get('/admin', cookie)).text();
      const csrf = html.match(/name="_csrf" value="([0-9a-f]+)"/)[1];
      return { cookie, csrf };
    }
  };
  return t;
}

const videoBody = (csrf, extra = {}) => ({
  _csrf: csrf, facebook_url: 'https://www.facebook.com/watch/?v=777', title: 'New one', description: '', subject: '2',
  'scriptures[0][book]': '43', 'scriptures[0][chapter_start]': '3', 'scriptures[0][verse_start]': '16',
  'scriptures[0][chapter_end]': '4', 'scriptures[0][verse_end]': '',
  'scriptures[1][book]': '19', 'scriptures[1][chapter_start]': '23', 'scriptures[1][verse_start]': '',
  'scriptures[1][chapter_end]': '', 'scriptures[1][verse_end]': '',
  'scriptures[2][book]': '', // an empty row added in the browser is ignored
  tags: 'Hope, Holy Spirit', ...extra
});

test('add a video with several passages and new tags; every save is backed up', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    const add = await t.post('/admin/videos', videoBody(csrf), cookie);
    assert.equal(add.status, 302);
    const rec = t.read('videos.json').find(v => v.title === 'New one');
    assert.deepEqual(rec.scriptures, [
      { book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: 4, verse_end: 54 },
      { book_id: 19, chapter_start: 23, verse_start: null, chapter_end: null, verse_end: null }
    ]);
    assert.deepEqual(rec.tags, ['hope', 'holy-spirit']);
    assert.equal(rec.facebook_video_id, '777');
    assert.equal(rec.presenter_id, 1);
    assert.deepEqual(t.read('tags.json').find(t => t.slug === 'holy-spirit'), { slug: 'holy-spirit', name: 'Holy Spirit' });
    const backups = fs.readdirSync(path.join(t.dir, 'backups'));
    assert.ok(backups.some(f => f.startsWith('videos.backup-')) && backups.some(f => f.startsWith('tags.backup-')));
    const admin = await t.page('/admin', cookie);
    assert.match(admin.html, /John 3:16–4:54; Psalm 23/);
    assert.doesNotMatch(admin.html, /\son(click|submit|change)=/i, 'no inline handlers');
    assert.match(admin.html, /<form method="post" action="\/admin\/videos\/\d+\/delete" class="inline" data-confirm=/);
    assert.match(admin.html, /<template id="passage-template">/);
  } finally { t.close(); }
});

test('a validation error while editing keeps the id, so fixing it does not create a duplicate', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    const before = t.read('videos.json');
    const sp = before.find(v => v.title === 'Shepherd psalm');
    const bad = await t.post('/admin/videos', videoBody(csrf, { id: String(sp.id), title: 'Shepherd psalm', 'scriptures[1][verse_start]': '99' }), cookie);
    assert.equal(bad.status, 400);
    const html = await bad.text();
    assert.match(html, /Passage 2: Psalm 23 has verses 1–6/);
    assert.match(html, new RegExp(`<input type="hidden" name="id" value="${sp.id}">`));
    const ok = await t.post('/admin/videos', videoBody(csrf, { id: String(sp.id), title: 'Shepherd psalm' }), cookie);
    assert.equal(ok.status, 302);
    const after = t.read('videos.json');
    assert.equal(after.length, before.length, 'no duplicate');
    assert.equal(after.find(v => v.id === sp.id).scriptures.length, 2);
    assert.equal(after.find(v => v.id === sp.id).published_at, sp.published_at);
  } finally { t.close(); }
});

test('video form: Facebook link shapes, required subject and passage', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    await t.post('/admin/videos', videoBody(csrf, { title: 'Reel', facebook_url: 'https://m.facebook.com/reel/2592038621299208?mibextid=abc', vertical: 'on' }), cookie);
    const reel = t.read('videos.json').find(v => v.title === 'Reel');
    assert.equal(reel.facebook_url, 'https://www.facebook.com/reel/2592038621299208');
    assert.equal(reel.facebook_video_id, '2592038621299208');
    assert.equal(reel.vertical, true);
    const errors = [
      [{ facebook_url: 'https://www.youtube.com/watch?v=1' }, /facebook\.com or fb\.watch/],
      [{ facebook_url: 'https://www.facebook.com/someone/posts/123' }, /isn&#39;t a video/],
      [{ subject: '' }, /Choose a subject/],
      [{ 'scriptures[0][book]': '', 'scriptures[1][book]': '' }, /at least one Bible passage/],
      [{ title: ' ' }, /Title is required/],
      [{ tags: 'ok, <script>' }, /Tag name can use/]
    ];
    for (const [extra, re] of errors) {
      const r = await t.post('/admin/videos', videoBody(csrf, extra), cookie);
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.match(await r.text(), re);
    }
  } finally { t.close(); }
});

test('admin changes need the CSRF token; pages need a session', async () => {
  const t = await start();
  try {
    const { cookie } = await t.login();
    assert.equal((await t.post('/admin/videos', videoBody('nope'), cookie)).status, 403);
    assert.equal((await t.post('/admin/videos/1/delete', {}, cookie)).status, 403);
    assert.equal((await t.post('/admin/subjects', { name: 'X' }, cookie)).status, 403);
    assert.equal(t.read('videos.json').length, 7, 'nothing changed');
    const anon = await t.get('/admin');
    assert.equal(anon.status, 302);
    assert.equal(anon.headers.get('location'), '/login');
    assert.equal((await t.get('/api/admin/tags')).status, 401);
    const forged = 'session=admin.1.99999999999999.' + 'a'.repeat(64);
    assert.equal((await t.get('/admin', forged)).status, 302, 'forged cookie rejected');
  } finally { t.close(); }
});

test('logout ends every session; lockout after 5 wrong passphrases', async () => {
  const t = await start();
  try {
    const a = await t.login();
    const b = await t.login(); // a second device
    assert.equal((await t.post('/logout', { _csrf: a.csrf }, a.cookie)).status, 302);
    assert.equal((await t.get('/admin', a.cookie)).status, 302);
    assert.equal((await t.get('/admin', b.cookie)).status, 302, 'other device logged out too');
    for (let i = 0; i < 4; i++) assert.equal((await t.post('/login', { password: 'wrong' })).status, 401);
    const fifth = await t.post('/login', { password: 'wrong' });
    assert.equal(fifth.status, 429);
    assert.match(await fifth.text(), /Too many attempts/);
    assert.equal((await t.post('/login', { password: PASS })).status, 429, 'even the right passphrase waits');
    // X-Forwarded-For is ignored without a trusted proxy, so it can't dodge the lock
    const spoof = await fetch(t.base + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ password: PASS }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '9.9.9.9' } });
    assert.equal(spoof.status, 429);
  } finally { t.close(); }
});

test('production: refuses to start without secrets; Secure cookie when it does', async () => {
  assert.throws(() => createApp({ dataDir: makeDataDir(), quiet: true, env: { NODE_ENV: 'production', ADMIN_PASSWORD_HASH: HASH } }), /SESSION_SECRET/);
  assert.throws(() => createApp({ dataDir: makeDataDir(), quiet: true, env: { NODE_ENV: 'production', SESSION_SECRET: 'short' } }), /SESSION_SECRET.*ADMIN_PASSWORD_HASH/);
  const t = await start({ env: { NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(40) } });
  try {
    const r = await t.post('/login', { password: PASS });
    assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure/);
  } finally { t.close(); }
});

test('subjects: add, rename, delete only with a replacement when in use', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    assert.equal((await t.post('/admin/subjects', { _csrf: csrf, name: 'Worship' }, cookie)).status, 302);
    assert.deepEqual(t.read('subjects.json').at(-1), { id: 4, name: 'Worship' });
    const dup = await t.post('/admin/subjects', { _csrf: csrf, name: 'worship' }, cookie);
    assert.equal(dup.status, 400);
    assert.match(await dup.text(), /already a subject/);
    await t.post('/admin/subjects/4/rename', { _csrf: csrf, name: 'Praise & Worship' }, cookie);
    assert.equal(t.read('subjects.json').find(s => s.id === 4).name, 'Praise & Worship');
    // Prayer (2) is used by two videos
    const refused = await t.post('/admin/subjects/2/delete', { _csrf: csrf }, cookie);
    assert.equal(refused.status, 400);
    assert.match(await refused.text(), /2 videos use this subject/);
    await t.post('/admin/subjects/2/delete', { _csrf: csrf, replacement: '4' }, cookie);
    assert.ok(!t.read('subjects.json').some(s => s.id === 2));
    assert.equal(t.read('videos.json').filter(v => v.subject_id === 4).length, 2);
    const pageHtml = (await t.page('/admin/subjects', cookie)).html;
    assert.match(pageHtml, /value="Praise &amp; Worship"/);
    assert.match(pageHtml, /2 videos/);
  } finally { t.close(); }
});

test('tags: add, rename keeps the slug, delete merges into another tag', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    await t.post('/admin/tags', { _csrf: csrf, name: 'Holy Spirit' }, cookie);
    assert.deepEqual(t.read('tags.json').at(-1), { slug: 'holy-spirit', name: 'Holy Spirit' });
    await t.post('/admin/tags/comfort/rename', { _csrf: csrf, name: 'Comfort & Peace' }, cookie);
    assert.deepEqual(t.read('tags.json').find(x => x.slug === 'comfort'), { slug: 'comfort', name: 'Comfort & Peace' });
    // "Shepherd psalm" has comfort + prayer: merging comfort into prayer must not duplicate
    await t.post('/admin/tags/comfort/delete', { _csrf: csrf, replacement: 'prayer' }, cookie);
    const vids = t.read('videos.json');
    assert.deepEqual(vids.find(v => v.title === 'Shepherd psalm').tags, ['prayer']);
    assert.deepEqual(vids.find(v => v.title === 'The Good Shepherd').tags, ['prayer']);
    await t.post('/admin/tags/grace/delete', { _csrf: csrf }, cookie);
    assert.ok(!t.read('videos.json').some(v => v.tags.includes('grace')));
    const api = await (await t.get('/api/admin/tags', cookie)).json();
    assert.ok(api.some(x => x.slug === 'holy-spirit'));
  } finally { t.close(); }
});

test('presenter: edit details (shown on /about) and upload a photo', async () => {
  const t = await start();
  try {
    const { cookie, csrf } = await t.login();
    const form = (await t.page('/admin/presenters/1', cookie)).html;
    assert.match(form, /<template id="edu-template">/);
    const save = await t.post('/admin/presenters/1', {
      _csrf: csrf, name: 'Alyona Chase', title: 'Senior Pastor', pastor_since: '2010',
      bio: 'First paragraph.\n\nSecond <b>paragraph</b>.',
      'education[0][degree]': 'M.Div.', 'education[0][school]': 'Seminary', 'education[0][year]': '2008',
      'education[1][degree]': '', 'links[facebook]': 'https://www.facebook.com/alyona', 'links[website]': ''
    }, cookie);
    assert.equal(save.status, 302);
    const p = t.read('presenters.json')[0];
    assert.equal(p.pastor_since, 2010);
    assert.deepEqual(p.education, [{ degree: 'M.Div.', school: 'Seminary', year: 2008 }]);
    const about = (await t.page('/about')).html;
    assert.match(about, /Senior Pastor/);
    assert.match(about, /Pastor since 2010 · \d+ years in ministry/);
    assert.match(about, /<strong>M\.Div\.<\/strong>, Seminary \(2008\)/);
    assert.match(about, /<p>Second &lt;b&gt;paragraph&lt;\/b&gt;\.<\/p>/);

    const bad = await t.post('/admin/presenters/1', { _csrf: csrf, name: 'A', pastor_since: '1800' }, cookie);
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /Pastor since must be a year/);

    const upload = (body, type, token = csrf) => fetch(t.base + '/admin/presenters/1/photo', {
      method: 'POST', body, headers: { cookie, 'content-type': type, 'x-csrf-token': token }
    });
    assert.equal((await upload(PNG, 'image/png', 'bad')).status, 403);
    assert.equal((await upload(Buffer.from('not an image at all'), 'image/png')).status, 415);
    assert.equal((await upload(Buffer.alloc(3 * 1024 * 1024), 'image/jpeg')).status, 413);
    const ok = await upload(PNG, 'image/png');
    assert.equal(ok.status, 200);
    const { photo } = await ok.json();
    assert.match(photo, /^\/uploads\/presenter-1-\d+\.png$/);
    const img = await t.get(photo);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.match((await t.page('/about')).html, new RegExp(`<img class="presenter-photo" src="${photo}"`));
  } finally { t.close(); }
});
