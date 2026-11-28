'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scripture: S, ref } = require('./helpers');

const R = (book_id, cs, vs = null, ce = null, ve = null) =>
  ({ book_id, chapter_start: cs, verse_start: vs, chapter_end: ce, verse_end: ve });
const JOHN = 43;

test('format: single verse, verse range, whole chapter, chapter range, cross-chapter', () => {
  assert.equal(S.format(R(JOHN, 3, 16)), 'John 3:16');
  assert.equal(S.format(R(JOHN, 3, 16, null, 18)), 'John 3:16–18');
  assert.equal(S.format(R(JOHN, 3)), 'John 3');
  assert.equal(S.format(R(JOHN, 3, null, 5)), 'John 3–5');             // was "John 3–5:undefined"
  assert.equal(S.format(R(JOHN, 3, 16, 4, 2)), 'John 3:16–4:2');
  assert.equal(S.format(R(999, 1)), '');
});

test('normalize: end chapter without end verse runs to the end of that chapter', () => {
  // was silently "John 3:16–4:16"
  assert.deepEqual(S.normalize(R(JOHN, 3, 16, 4)), R(JOHN, 3, 16, 4, 54));
  assert.equal(S.format(S.normalize(R(JOHN, 3, 16, 4))), 'John 3:16–4:54');
});

test('normalize: collapses redundant forms and accepts form strings', () => {
  assert.deepEqual(S.normalize(R(JOHN, 3, 16, 3, 18)), R(JOHN, 3, 16, null, 18));
  assert.deepEqual(S.normalize(R(JOHN, 3, 16, 3, 16)), R(JOHN, 3, 16));
  assert.deepEqual(S.normalize(R(JOHN, 3, null, 3)), R(JOHN, 3));
  assert.deepEqual(S.normalize(R(JOHN, 3, null, 5, 10)), R(JOHN, 3, 1, 5, 10));
  assert.deepEqual(S.normalize(R(JOHN, 3, null, null, 10)), R(JOHN, 3, 1, null, 10));
  assert.deepEqual(S.normalize({ book_id: '43', chapter_start: '3', verse_start: '', chapter_end: '', verse_end: '' }), R(JOHN, 3));
  const once = S.normalize(R(JOHN, 3, 16, 4));
  assert.deepEqual(S.normalize(once), once, 'idempotent');
});

test('validate: accepts good references', () => {
  for (const r of [R(JOHN, 3), R(JOHN, 3, 16), R(JOHN, 3, 16, null, 18), R(JOHN, 3, null, 5), R(JOHN, 3, 16, 4, 2),
    R(19, 119, 176), R(65, 1, 25), R(1, 50, 26)]) assert.equal(S.validate(r), null, S.format(r));
});

test('validate: rejects bad books, chapters, verses and backwards ranges', () => {
  assert.match(S.validate(R(0, 1)), /book/);
  assert.match(S.validate(R(JOHN, 22)), /chapters 1–21/);
  assert.match(S.validate(R(JOHN, 0)), /chapters/);
  assert.match(S.validate(R(JOHN, 3, 37)), /John 3 has verses 1–36/);
  assert.match(S.validate(R(JOHN, 3, 16, 4, 55)), /John 4 has verses 1–54/);
  assert.match(S.validate(R(JOHN, 3, 16, null, 10)), /before/);
  assert.match(S.validate(R(JOHN, 5, 1, 4, 1)), /before/);
  assert.match(S.validate(R(JOHN, 3, 16, 25)), /chapters/);
  assert.match(S.validate(R(JOHN, 3.5)), /chapters/);
});

test('range: positions for verse, chapter, chapter range', () => {
  assert.deepEqual(S.range(R(JOHN, 3, 16)), [3016, 3016]);
  assert.deepEqual(S.range(R(JOHN, 3)), [3001, 3036]);
  assert.deepEqual(S.range(R(JOHN, 3, null, 5)), [3001, 5047]);
  assert.deepEqual(S.range(R(JOHN, 3, 16, null, 18)), [3016, 3018]);
  assert.deepEqual(S.range(R(JOHN, 3, 16, 4, 2)), [3016, 4002]);
});

test('overlaps: verse inside a range, chapter touch, book-only, other book', () => {
  const q = (b, ch = null, vs = null) => R(b, ch, vs);
  assert.ok(S.overlaps(ref('John 3:1-21'), q(JOHN, 3, 16)));
  assert.ok(!S.overlaps(ref('John 3:1-15'), q(JOHN, 3, 16)));
  assert.ok(S.overlaps(ref('John 2:23-3:2'), q(JOHN, 3)));
  assert.ok(S.overlaps(ref('John 2-4'), q(JOHN, 3, 30)));
  assert.ok(!S.overlaps(ref('John 4'), q(JOHN, 3)));
  assert.ok(S.overlaps(ref('John 21:25'), q(JOHN)));
  assert.ok(!S.overlaps(ref('1 John 3:16'), q(JOHN, 3, 16)));
  assert.ok(S.overlaps(ref('John 3'), q(JOHN, 3, 36)));
  assert.ok(!S.overlaps(ref('John 3'), q(JOHN, 4, 1)));
});

test('sortKey: canonical order (book, chapter, verse)', () => {
  const order = ['Genesis 1:1', 'Genesis 1:2', 'Genesis 2', 'Psalm 23', 'Malachi 4:6', 'Matthew 1:1', 'John 3:16', 'Revelation 22:21'];
  const keys = order.map(t => S.sortKey(ref(t)));
  assert.deepEqual([...keys].sort((a, b) => a - b), keys);
  assert.equal(S.sortKey(undefined), Number.MAX_SAFE_INTEGER);
});

test('parse: typed references in many shapes', () => {
  const p = t => (S.parse(t) || []).map(S.format).join('; ');
  assert.equal(p('John 3:16'), 'John 3:16');
  assert.equal(p('jn 3:16'), 'John 3:16');
  assert.equal(p('jn3:16'), 'John 3:16');
  assert.equal(p('John 3:16-18'), 'John 3:16–18');
  assert.equal(p('John 3:16–4:2'), 'John 3:16–4:2');
  assert.equal(p('John 3 - 5'), 'John 3–5');
  assert.equal(p('Psalm 23'), 'Psalm 23');
  assert.equal(p('ps 119:105'), 'Psalm 119:105');
  assert.equal(p('1 Cor 13:4-7'), '1 Corinthians 13:4–7');
  assert.equal(p('I John 4:8'), '1 John 4:8');
  assert.equal(p('Song of Solomon 2:4'), 'Song of Solomon 2:4');
  assert.equal(p('Jude 24'), 'Jude 1:24');            // one-chapter books cited by verse
  assert.equal(p('Philemon 4-7'), 'Philemon 1:4–7');
  assert.equal(p('3 John 1:2'), '3 John 1:2');
  assert.equal(p('Jude 1'), 'Jude 1:1');
  assert.equal(p('Romans 8:28; Phil 4:13'), 'Romans 8:28; Philippians 4:13');
  assert.equal(p('Lamentations 3:22-23'), 'Lamentations 3:22–23');
});

test('parse: rejects nonsense and out-of-range references', () => {
  for (const t of ['', 'hope', 'John', 'John 22', 'John 3:37', 'Nope 3:16', 'John 3:16; nonsense', '3:16']) {
    assert.equal(S.parse(t), null, `"${t}"`);
  }
});

test('parseBook: bare book names only', () => {
  assert.equal(S.parseBook('Romans').name, 'Romans');
  assert.equal(S.parseBook('1 cor').name, '1 Corinthians');
  assert.equal(S.parseBook('John 3:16'), null);
  assert.equal(S.parseBook('prayer'), null);
});
