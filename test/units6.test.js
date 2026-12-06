'use strict';
// Unit tests for the Week 6 libraries: Facebook links, taxonomy,
// presenters and security helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFacebookUrl, isVerticalUrl } = require('../lib/facebook-url');
const T = require('../lib/taxonomy');
const P = require('../lib/presenters');
const { createSessions, createLoginLimiter, resolveSecret } = require('../lib/security');

// ---------- Facebook links ----------
test('parseFacebookUrl accepts the link shapes people copy and tidies them', () => {
  const cases = [
    ['https://www.facebook.com/reel/2135953357280845', 'https://www.facebook.com/reel/2135953357280845', '2135953357280845', true],
    ['https://m.facebook.com/reel/2592038621299208/?mibextid=xyz', 'https://www.facebook.com/reel/2592038621299208', '2592038621299208', true],
    ['https://www.facebook.com/watch/?v=123&ref=sharing', 'https://www.facebook.com/watch/?v=123', '123', false],
    ['http://web.facebook.com/watch?v=123', 'https://www.facebook.com/watch/?v=123', '123', false],
    ['https://www.facebook.com/SomePage/videos/a-title/987/', 'https://www.facebook.com/SomePage/videos/987/', '987', false],
    ['https://www.facebook.com/share/v/1AbC2dE/', 'https://www.facebook.com/share/v/1AbC2dE/', null, false],
    ['https://www.facebook.com/share/r/1AbC2dE/', 'https://www.facebook.com/share/r/1AbC2dE/', null, true],
    ['https://fb.watch/abC-12/', 'https://fb.watch/abC-12/', null, false]
  ];
  for (const [input, url, id, vertical] of cases) {
    assert.deepEqual(
      (({ url: u, id: i, vertical: v }) => ({ url: u, id: i, vertical: v }))(parseFacebookUrl(input)),
      { url, id, vertical }, input);
  }
  for (const bad of ['', 'facebook.com/reel/1', 'https://evil.com/reel/1', 'https://www.facebook.com.evil.com/reel/1',
    'https://www.facebook.com/someone/posts/1', 'javascript:alert(1)', 'https://www.facebook.com/reel/abc']) {
    assert.ok(parseFacebookUrl(bad).error, bad);
  }
  assert.equal(isVerticalUrl('https://www.facebook.com/reel/1'), true);
  assert.equal(isVerticalUrl('https://www.facebook.com/watch/?v=1'), false);
});

// ---------- taxonomy ----------
test('slugify and titleCase', () => {
  assert.equal(T.slugify('  Holy Spirit! '), 'holy-spirit');
  assert.equal(T.slugify('#Faith'), 'faith');
  assert.equal(T.titleCase('holy-spirit'), 'Holy Spirit');
});

test('taxonomy: names are cleaned and checked', () => {
  assert.equal(T.cleanName('  Holy   Spirit ', 'Tag'), 'Holy Spirit');
  assert.throws(() => T.cleanName('', 'Tag'), /required/);
  assert.throws(() => T.cleanName('x'.repeat(41), 'Tag'), /40 characters/);
  assert.throws(() => T.cleanName('<b>', 'Tag'), /can use letters/);
});

test('taxonomy: subjects and tags never change the input arrays', () => {
  const subjects = Object.freeze([{ id: 1, name: 'Faith' }, { id: 2, name: 'Hope' }]);
  const videos = Object.freeze([{ id: 1, subject_id: 1, tags: ['a', 'b'] }, { id: 2, subject_id: 2, tags: ['b'] }]);
  assert.deepEqual(T.addSubject(subjects, 'Love').subject, { id: 3, name: 'Love' });
  assert.throws(() => T.renameSubject(subjects, 2, 'FAITH'), /already a subject/);
  assert.throws(() => T.deleteSubject(subjects, videos, 1, null), /1 video uses this subject/);
  const del = T.deleteSubject(subjects, videos, 1, 2);
  assert.deepEqual(del.videos.map(v => v.subject_id), [2, 2]);
  assert.equal(del.moved, 1);
  const tags = [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }];
  assert.throws(() => T.addTag(tags, 'a'), /already a tag/);
  assert.throws(() => T.renameTag(tags, 'a', 'B'), /merge it into that tag/);
  const merged = T.deleteTag(tags, videos, 'a', 'b');
  assert.deepEqual(merged.videos.map(v => v.tags), [['b'], ['b']]);
  assert.throws(() => T.deleteTag(tags, videos, 'a', 'a'), /different, existing tag/);
});

// ---------- presenters ----------
test('presenters: form cleaning, years in ministry, image type sniffing', () => {
  const now = Date.parse('2026-12-05');
  const p = P.cleanPresenter({ name: ' Alyona ', pastor_since: '2010', education: { 0: { degree: 'B.A.', year: '' }, 1: { degree: '', school: '' } }, links: { facebook: 'https://facebook.com/a' } }, P.PLACEHOLDER, now);
  assert.equal(p.name, 'Alyona');
  assert.deepEqual(p.education, [{ degree: 'B.A.', school: '', year: null }]);
  assert.equal(p.id, 1, 'keeps the id and photo of the existing record');
  assert.equal(P.yearsSince(2010, now), 16);
  assert.throws(() => P.cleanPresenter({ name: '' }, {}, now), /Name is required/);
  assert.throws(() => P.cleanPresenter({ name: 'A', links: { facebook: 'https://evil.com/x' } }, {}, now), /facebook\.com/);
  assert.throws(() => P.cleanPresenter({ name: 'A', links: { website: 'javascript:alert(1)' } }, {}, now), /https/);
  assert.throws(() => P.cleanPresenter({ name: 'A', pastor_since: '2027' }, {}, now), /year from 1950 to 2026/);
  assert.equal(P.imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'jpg');
  assert.equal(P.imageType(Buffer.from('RIFF0000WEBPVP8 ', 'ascii')), 'webp');
  assert.equal(P.imageType(Buffer.from('<svg onload=alert(1)>')), null);
});

// ---------- security ----------
test('sessions: signed, expiring, versioned; CSRF tokens tied to the session', () => {
  let version = 1, clock = 1000;
  const s = createSessions({ secret: 's'.repeat(32), getVersion: () => version, now: () => clock });
  const cookie = s.make();
  assert.equal(s.check(cookie), true);
  assert.equal(s.check(cookie.replace(/.$/, c => (c === 'a' ? 'b' : 'a'))), false, 'tampered signature');
  assert.equal(s.check(cookie.replace('admin.1.', 'admin.2.')), false, 'tampered version');
  const token = s.csrfToken(cookie);
  assert.equal(s.checkCsrf(cookie, token), true);
  assert.equal(s.checkCsrf(cookie, token.slice(1)), false);
  assert.equal(s.checkCsrf('', token), false);
  version = 2;
  assert.equal(s.check(cookie), false, 'old version rejected after logout');
  version = 1;
  clock += 8 * 24 * 3600 * 1000;
  assert.equal(s.check(cookie), false, 'expired');
  assert.equal(resolveSecret({}).length, 64, 'random secret in development');
});

test('login limiter locks after 5 failures and stays bounded in size', () => {
  let clock = 0;
  const l = createLoginLimiter({ maxEntries: 50, now: () => clock });
  for (let i = 0; i < 5; i++) l.fail('1.1.1.1');
  assert.equal(l.lockedMinutes('1.1.1.1'), 15);
  clock += 16 * 60 * 1000;
  assert.equal(l.lockedMinutes('1.1.1.1'), 0);
  for (let i = 0; i < 500; i++) l.fail('10.0.' + i);
  assert.ok(l.size <= 50);
});
