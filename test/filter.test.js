'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scripture, SUBJECTS, TAGS, sampleVideos } = require('./helpers');
const { createFilter, PAGE_SIZE } = require('../lib/filter');

const F = createFilter({ scripture, getSubjects: () => SUBJECTS, getTags: () => TAGS });
const videos = sampleVideos();
const titles = query => F.apply(videos, F.parseQuery(query)).list.map(v => v.title);
const sameSet = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());

test('book filter (by id or name)', () => {
  sameSet(titles({ book: '43' }), ['Born again', 'God so loved', 'The Good Shepherd', 'Shepherd psalm']);
  sameSet(titles({ book: 'Ephesians' }), ['Armor of God']);
});

test('chapter filter matches anything touching the chapter', () => {
  sameSet(titles({ book: '43', ch: '3' }), ['Born again', 'God so loved']);
  sameSet(titles({ book: '43', ch: '10' }), ['The Good Shepherd', 'Shepherd psalm']);
  sameSet(titles({ book: '1', ch: '2' }), ['Creation']);
});

test('verse filter uses overlap (John 3:16 finds the John 3:1–21 video)', () => {
  sameSet(titles({ book: '43', ch: '3', vs: '16' }), ['Born again', 'God so loved']);
  sameSet(titles({ book: '43', ch: '3', vs: '30' }), []);
  sameSet(titles({ book: '43', ch: '10', vs: '11' }), ['The Good Shepherd', 'Shepherd psalm']);
  sameSet(titles({ book: '43', ch: '10', vs: '1' }), ['The Good Shepherd']);
});

test('a video matches when ANY of its passages matches', () => {
  sameSet(titles({ book: '19' }), ['Shepherd psalm']);
});

test('invalid scripture params are ignored, not errors', () => {
  const f = F.parseQuery({ book: '43', ch: '99', vs: '5' });
  assert.equal(f.book, 43); assert.equal(f.ch, null); assert.equal(f.vs, null);
  const g = F.parseQuery({ book: '43', ch: '3', vs: '99' });
  assert.equal(g.ch, 3); assert.equal(g.vs, null);
  assert.equal(F.parseQuery({ book: 'xyz' }).book, null);
  assert.equal(F.parseQuery({ ch: '3' }).ch, null, 'chapter needs a book');
  assert.equal(F.parseQuery({ book: '-1' }).book, null);
});

test('testament filter', () => {
  sameSet(titles({ testament: 'OT' }), ['Shepherd psalm', 'Creation']);
  assert.equal(titles({ testament: 'NT' }).length, 6);
});

test('subject filter; unknown subject ignored', () => {
  sameSet(titles({ subject: '2' }), ['The Good Shepherd', 'Shepherd psalm']);
  assert.equal(titles({ subject: '99' }).length, videos.length);
});

test('tags: single, all-of (default), any-of, unknown tags ignored', () => {
  sameSet(titles({ tag: 'comfort' }), ['The Good Shepherd', 'Shepherd psalm']);
  sameSet(titles({ tag: ['comfort', 'prayer'] }), ['Shepherd psalm']);
  sameSet(titles({ tag: ['comfort', 'prayer'], match: 'any' }), ['The Good Shepherd', 'Shepherd psalm', 'Armor of God']);
  assert.deepEqual(F.parseQuery({ tag: ['nope', 'hope', 'hope'] }).tags, ['hope']);
});

test('combined filters', () => {
  sameSet(titles({ book: '43', subject: '1', tag: 'grace' }), ['Born again']);
  sameSet(titles({ testament: 'NT', tag: 'prayer' }), ['Shepherd psalm', 'Armor of God']);
});

test('text search: title, description, subject, tag, formatted reference', () => {
  sameSet(titles({ q: 'shepherd' }), ['The Good Shepherd', 'Shepherd psalm']);
  sameSet(titles({ q: 'BATTLE' }), ['Armor of God']);
  sameSet(titles({ q: 'healing' }), ['Armor of God']);         // subject name
  sameSet(titles({ q: 'comfort' }), ['The Good Shepherd', 'Shepherd psalm']); // tag
});

test('search box understands typed references', () => {
  sameSet(titles({ q: 'jn 3:16' }), ['Born again', 'God so loved']);
  sameSet(titles({ q: 'ps 23:4' }), ['Shepherd psalm']);
  sameSet(titles({ q: 'Genesis' }), ['Creation']);
  sameSet(titles({ q: 'gen 2:3' }), ['Creation']);
  const r = F.apply(videos, F.parseQuery({ q: 'John 10:11' }));
  assert.equal(r.searchRefs.length, 1);
});

test('sort: scripture (default), newest, oldest, subject, title', () => {
  assert.deepEqual(titles({}), ['Creation', 'Shepherd psalm', 'Born again', 'God so loved', 'The Good Shepherd', 'Love chapter', 'Armor of God']);
  assert.deepEqual(titles({ sort: 'newest' }), ['God so loved', 'Love chapter', 'Shepherd psalm', 'Born again', 'The Good Shepherd', 'Creation', 'Armor of God']);
  assert.deepEqual(titles({ sort: 'oldest' }), [...titles({ sort: 'newest' })].reverse());
  // Faith(1) < Healing(3) < Prayer(2); no-subject last; ties by scripture
  assert.deepEqual(titles({ sort: 'subject' }), ['Creation', 'Born again', 'God so loved', 'Armor of God', 'Shepherd psalm', 'The Good Shepherd', 'Love chapter']);
  assert.deepEqual(titles({ sort: 'title' }), ['Armor of God', 'Born again', 'Creation', 'God so loved', 'Love chapter', 'Shepherd psalm', 'The Good Shepherd']);
  assert.equal(F.parseQuery({ sort: 'bogus' }).sort, 'scripture');
});

test('pagination', () => {
  const many = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => ({ ...videos[0], id: i + 1, title: 'V' + String(i).padStart(3, '0') }));
  const p1 = F.apply(many, F.parseQuery({ sort: 'title' }));
  assert.equal(p1.total, PAGE_SIZE * 2 + 5); assert.equal(p1.pages, 3); assert.equal(p1.list.length, PAGE_SIZE);
  const p3 = F.apply(many, F.parseQuery({ sort: 'title', page: '3' }));
  assert.equal(p3.list.length, 5); assert.equal(p3.list[0].title, 'V' + String(PAGE_SIZE * 2).padStart(3, '0'));
  assert.equal(F.apply(many, F.parseQuery({ page: '99' })).page, 3, 'past the end clamps to last page');
  assert.equal(F.parseQuery({ page: 'abc' }).page, 1);
});

test('url(): shareable query strings round-trip through parseQuery', () => {
  const q = { book: '43', ch: '3', vs: '16', subject: '1', tag: ['hope', 'grace'], match: 'any', q: 'love', sort: 'newest', page: '2', testament: 'NT' };
  const f = F.parseQuery(q);
  const u = F.url(f);
  assert.equal(u, '/videos?book=43&ch=3&vs=16&testament=NT&subject=1&tag=hope&tag=grace&match=any&q=love&sort=newest&page=2');
  const back = Object.fromEntries([...new URL('http://x' + u).searchParams].reduce((m, [k, v]) => {
    m.set(k, m.has(k) ? [].concat(m.get(k), v) : v); return m;
  }, new Map()));
  assert.deepEqual(F.parseQuery(back), f);
  assert.equal(F.url(F.parseQuery({})), '/videos');
});

test('activeChips: one per filter, each link removes only that filter', () => {
  const f = F.parseQuery({ book: '43', ch: '3', subject: '1', tag: ['hope', 'grace'], q: 'x', page: '2' });
  const chips = F.activeChips(f);
  assert.deepEqual(chips.map(c => c.label), ['John 3', 'Subject: Faith', '#Hope', '#Grace', '“x”']);
  assert.equal(chips[0].href, '/videos?subject=1&tag=hope&tag=grace&q=x');
  assert.equal(chips[2].href, '/videos?book=43&ch=3&subject=1&tag=grace&q=x');
});

test('counts: per book and per chapter (a video counts once per chapter it touches)', () => {
  const c = F.counts(videos);
  assert.equal(c.book.get(43), 4);
  assert.equal(c.book.get(19), 1);
  assert.equal(c.chapter.get('43:3'), 2);
  assert.equal(c.chapter.get('1:1'), 1);
  assert.equal(c.chapter.get('1:2'), 1);
  assert.equal(F.tagCounts(videos).get('comfort'), 2);
});
