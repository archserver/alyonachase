'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { books, scripture } = require('./helpers');

test('66 books in canonical order with unique ids', () => {
  assert.equal(books.length, 66);
  books.forEach((b, i) => {
    assert.equal(b.id, i + 1);
    assert.equal(b.book_order, i + 1);
  });
});

test('39 Old Testament + 27 New Testament books', () => {
  assert.equal(books.filter(b => b.testament === 'OT').length, 39);
  assert.equal(books.filter(b => b.testament === 'NT').length, 27);
  assert.equal(books.find(b => b.name === 'Malachi').testament, 'OT');
  assert.equal(books.find(b => b.name === 'Matthew').testament, 'NT');
});

test('verse counts match chapter counts and KJV totals (1,189 chapters, 31,102 verses)', () => {
  for (const b of books) {
    assert.equal(b.verses.length, b.chapter_count, b.name);
    assert.ok(b.verses.every(n => Number.isInteger(n) && n > 0 && n < 1000), b.name);
  }
  assert.equal(books.reduce((s, b) => s + b.chapter_count, 0), 1189);
  assert.equal(books.reduce((s, b) => s + b.verses.reduce((a, c) => a + c, 0), 0), 31102);
  assert.equal(books.find(b => b.name === 'Psalm').verses[118], 176); // Psalm 119
});

test('every book has aliases and no alias points at two books', () => {
  // createScripture throws on an ambiguous alias, so building it is the collision check
  assert.ok(scripture);
  for (const b of books) assert.ok(Array.isArray(b.aliases) && b.aliases.length, b.name);
});

test('aliases resolve to the right book', () => {
  const cases = { jn: 'John', '1 jn': '1 John', '1jn': '1 John', 'I John': '1 John', 'first john': '1 John',
    '3 Jn': '3 John', Ps: 'Psalm', Psalms: 'Psalm', 'Song of Songs': 'Song of Solomon', SOS: 'Song of Solomon',
    Phil: 'Philippians', Phlm: 'Philemon', 'Phm.': 'Philemon', Rev: 'Revelation', Revelations: 'Revelation',
    'ii cor': '2 Corinthians', '2 Cor.': '2 Corinthians', Matt: 'Matthew', Mt: 'Matthew', jas: 'James',
    eccles: 'Ecclesiastes', deut: 'Deuteronomy', ezek: 'Ezekiel', 'Judg': 'Judges', jude: 'Jude', roma: 'Romans' };
  for (const [input, name] of Object.entries(cases)) {
    assert.equal(scripture.findBook(input)?.name, name, `"${input}"`);
  }
});

test('ambiguous or unknown book names do not match', () => {
  for (const input of ['j', 'jo', 'hope', 'faith', 'zz', '', '1']) assert.equal(scripture.findBook(input), null, `"${input}"`);
});
