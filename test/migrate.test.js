'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scripture } = require('./helpers');
const { migrate, needsMigration, slugify, facebookVideoId } = require('../lib/migrate');

const v1 = () => ([
  { id: 1, title: 'Sample', description: 'd', facebook_url: 'https://www.facebook.com/watch/?v=123',
    subject_id: 1, subject_name: 'Faith', book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: null, verse_end: null,
    tags: ['faith', 'Love'], featured: true, published_at: 1700 },
  { id: 2, title: 'Range', facebook_url: 'https://www.facebook.com/somepage/videos/456/', subject_id: 2,
    book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: 4, verse_end: null, tags: [], published_at: 1800, ref_display: 'x', embed_html: '<i>' },
  { id: 3, title: 'Chapters', facebook_url: 'https://www.facebook.com/reel/789', book_id: 43, chapter_start: 3, verse_start: null, chapter_end: 5, verse_end: null, published_at: 1900 }
]);

test('v1 → v2: scriptures array, ids, no copied/derived fields', () => {
  const r = migrate(v1(), ['grace', 'hope'], scripture);
  assert.ok(r.changed);
  const [a, b, c] = r.videos;
  assert.deepEqual(a.scriptures, [{ book_id: 43, chapter_start: 3, verse_start: 16, chapter_end: null, verse_end: null }]);
  assert.equal(a.facebook_video_id, '123');
  assert.equal(a.presenter_id, null);
  assert.equal(a.updated_at, 1700);
  for (const k of ['subject_name', 'book_id', 'chapter_start', 'verse_start', 'chapter_end', 'verse_end', 'ref_display', 'embed_html'])
    for (const v of r.videos) assert.ok(!(k in v), `${k} removed`);
  assert.deepEqual(a.tags, ['faith', 'love']);
  // end chapter without end verse → end of that chapter
  assert.equal(scripture.format(b.scriptures[0]), 'John 3:16–4:54');
  assert.equal(b.facebook_video_id, '456');
  assert.equal(scripture.format(c.scriptures[0]), 'John 3–5');
  assert.equal(c.facebook_video_id, '789');
  assert.deepEqual(c.tags, []);
});

test('tags become {slug,name} and every used tag exists in tags.json', () => {
  const r = migrate(v1(), ['grace', 'hope', 'Hope'], scripture);
  assert.deepEqual(r.tags, [
    { slug: 'grace', name: 'Grace' }, { slug: 'hope', name: 'Hope' },
    { slug: 'faith', name: 'Faith' }, { slug: 'love', name: 'Love' }
  ]);
});

test('idempotent: migrating v2 data changes nothing', () => {
  const once = migrate(v1(), ['grace'], scripture);
  assert.ok(!needsMigration(once.videos, once.tags));
  const twice = migrate(once.videos, once.tags, scripture);
  assert.equal(twice.changed, false);
  assert.deepEqual(twice.videos, once.videos);
});

test('needsMigration detects old videos or old tags', () => {
  assert.ok(needsMigration(v1(), []));
  assert.ok(needsMigration([], ['hope']));
  assert.ok(!needsMigration([], []));
});

test('unknown future fields are kept', () => {
  const r = migrate([{ ...v1()[0], status: 'draft' }], [], scripture);
  assert.equal(r.videos[0].status, 'draft');
});

test('slugify and facebookVideoId helpers', () => {
  assert.equal(slugify('  Holy Spirit! '), 'holy-spirit');
  assert.equal(slugify('#Faith'), 'faith');
  assert.equal(facebookVideoId('https://fb.watch/abc/'), null);
  assert.equal(facebookVideoId('https://www.facebook.com/watch?v=42&ref=x'), '42');
  assert.equal(facebookVideoId('https://www.facebook.com/page/videos/title-slug/987/'), '987');
});
