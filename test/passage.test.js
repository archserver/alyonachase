'use strict';
// Bible passage panel: the server service (lib/passage.js), its API route, the video page
// markup, and the browser panel (public/js/passage.js) with a small fake DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { scripture, makeDataDir } = require('./helpers');
const { createPassageService, parseChapter, verseText, BOOK_CODES } = require('../lib/passage');
const { createApp } = require('../server');

/** A chapter in the API's shape: a heading, a paragraph break, then `count` verses. */
function chapterJson(book, number, count = 20) {
  const content = [{ type: 'heading', content: [`Heading ${book} ${number}`] }, { type: 'line_break', paragraph: 'p' }];
  for (let v = 1; v <= count; v++) content.push({ type: 'verse', number: v, content: [`${book} ${number}:${v} text`, { noteId: v }] });
  return { translation: { id: 'BSB', englishName: 'Berean Standard Bible' }, chapter: { number, content } };
}

/** Fake fetch for bible.helloao.org; records URLs. `fail` makes every call return 503. */
function apiFetch({ fail = false } = {}) {
  const f = async url => {
    f.calls.push(url);
    if (fail) return { ok: false, status: 503, json: async () => ({}) };
    const [, book, ch] = url.match(/\/api\/\w+\/(\w+)\/(\d+)\.json$/);
    return { ok: true, status: 200, json: async () => chapterJson(book, +ch) };
  };
  f.calls = [];
  return f;
}

const john = (cs, vs = null, ce = null, ve = null) => ({ book_id: 43, chapter_start: cs, verse_start: vs, chapter_end: ce, verse_end: ve });

test('verseText joins plain text, puts poetry lines on new lines, and drops footnote markers', () => {
  assert.equal(verseText(['Jesus replied,', { text: '“Truly, I tell you.', wordsOfJesus: true }, { noteId: 3 }, { text: '”' }]),
    'Jesus replied, “Truly, I tell you.”');
  assert.equal(verseText([{ text: 'The LORD is my shepherd;', poem: 1 }, { noteId: 1 }, { text: 'I shall not want.', poem: 2 }]),
    'The LORD is my shepherd;\nI shall not want.');
  assert.equal(verseText([{ text: 'He guides me', poem: 2 }, { lineBreak: true }, { text: 'for His name.', poem: 2 }]), 'He guides me\nfor His name.');
});

test('parseChapter attaches headings and paragraph breaks to the next verse', () => {
  const verses = parseChapter(chapterJson('JHN', 3, 2).chapter.content);
  assert.deepEqual(verses, [
    { verse: 1, text: 'JHN 3:1 text', heading: 'Heading JHN 3', para: true },
    { verse: 2, text: 'JHN 3:2 text' }
  ]);
});

test('book codes line up with books.json order', () => {
  assert.equal(BOOK_CODES.length, 66);
  assert.equal(BOOK_CODES[scripture.byId.get(43).book_order - 1], 'JHN');
  assert.equal(BOOK_CODES[scripture.byId.get(19).book_order - 1], 'PSA');
});

test('getPassage keeps only the verses in range, across chapters, and caches chapters', async () => {
  const fetchFn = apiFetch();
  const svc = createPassageService({ scripture, fetchFn });
  const one = await svc.getPassage(john(3, 16, null, 18));
  assert.equal(fetchFn.calls[0], 'https://bible.helloao.org/api/BSB/JHN/3.json');
  assert.equal(one.label, 'John 3:16–18');
  assert.equal(one.translation, 'Berean Standard Bible');
  assert.deepEqual(one.chapters.map(c => [c.chapter, c.verses.map(v => v.verse)]), [[3, [16, 17, 18]]]);

  const cross = await svc.getPassage(john(3, 19, 4, 2));
  assert.deepEqual(cross.chapters.map(c => [c.chapter, c.verses.map(v => v.verse)]), [[3, [19, 20]], [4, [1, 2]]]);
  assert.equal(fetchFn.calls.length, 2, 'John 3 came from the cache; only John 4 was fetched');

  assert.deepEqual((await svc.getPassage(john(3, 16))).chapters[0].verses.map(v => v.verse), [16], 'single verse');
  assert.equal((await svc.getPassage(john(5))).chapters[0].verses.length, 20, 'whole chapter');
});

test('getPassage cuts very long passages and reports API failures (then retries later)', async () => {
  const svc = createPassageService({ scripture, fetchFn: apiFetch() });
  const long = await svc.getPassage(john(1, null, 10, null));
  assert.equal(long.chapters.length, 5);
  assert.equal(long.truncated, true);

  const failing = apiFetch({ fail: true });
  const down = createPassageService({ scripture, fetchFn: failing });
  await assert.rejects(down.getPassage(john(3, 16)), /responded 503/);
  await assert.rejects(down.getPassage(john(3, 16)), /responded 503/);
  assert.equal(failing.calls.length, 2, 'a failed chapter is not cached');

  const offline = createPassageService({ scripture, fetchFn: async () => { throw new Error('ENOTFOUND'); } });
  await assert.rejects(offline.getPassage(john(3, 16)), /could not be reached/);
  assert.throws(() => createPassageService({ scripture, translation: '../x' }), /PASSAGE_TRANSLATION/);
});

// ---------- API route and page ----------
async function startApp(fetchFn, env = {}) {
  const app = createApp({ dataDir: makeDataDir(), quiet: true, fetchFn, env });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => server.close() };
}

test('GET /api/videos/:id/passages returns the text, and the video page has the panel', async () => {
  const fetchFn = apiFetch();
  const t = await startApp(fetchFn, { PASSAGE_TRANSLATION: 'eng_kjv' });
  try {
    const res = await fetch(`${t.base}/api/videos/1/passages`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.passages.length >= 1);
    assert.ok(body.passages[0].chapters[0].verses.length >= 1);
    assert.match(fetchFn.calls[0], /\/api\/eng_kjv\//);
    assert.equal((await fetch(`${t.base}/api/videos/999/passages`)).status, 404);

    const html = await (await fetch(`${t.base}/videos/1`)).text();
    assert.match(html, /<section class="passage-panel" data-passage-panel data-src="\/api\/videos\/1\/passages"/);
    assert.match(html, /<template id="verse-template">/);
    assert.match(html, /<script type="module" src="\/js\/passage\.js"><\/script>/);
  } finally { t.close(); }

  const down = await startApp(apiFetch({ fail: true }));
  try {
    const res = await fetch(`${down.base}/api/videos/1/passages`);
    assert.equal(res.status, 502);
    assert.match((await res.json()).passages[0].error, /503/);
  } finally { down.close(); }
});

// ---------- browser panel ----------
/** DOM for PassagePanel: elements with children, classes, dataset and attributes. */
function el(tag = 'div') {
  const node = {
    tagName: tag.toUpperCase(), children: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, textContent: '', className: '', scrollTop: 5,
    classList: { add(c) { node.className = `${node.className} ${c}`.trim(); } },
    setAttribute(k, v) { node.attrs[k] = v; },
    addEventListener(type, fn) { node.listeners[type] = fn; },
    replaceChildren(...kids) { node.children = kids; },
    cloneNode() {
      const copy = el(tag);
      copy.className = node.className;
      copy.parts = { '.vnum': el('sup'), '.vtext': el('span') };
      copy.querySelector = s => copy.parts[s];
      return copy;
    }
  };
  return node;
}
function fakePanel() {
  const parts = { '.passage-tabs': el(), '.passage-scroll': el(), '.passage-credit': el('p'), '#verse-template': { content: { firstElementChild: el('p') } } };
  globalThis.document = { createElement: el };
  return { dataset: { src: '/api/videos/1/passages' }, querySelector: s => parts[s], parts };
}
const jsonResponse = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('client panel: renders verses from the template, tabs for several passages, and switches', async () => {
  const { PassagePanel } = await import('../public/js/passage.js');
  const element = fakePanel();
  const passages = [
    { label: 'John 3:16–17', translation: 'Berean Standard Bible', truncated: false,
      chapters: [{ chapter: 3, verses: [{ verse: 16, text: 'For God so loved', heading: 'For God So Loved', para: true }, { verse: 17, text: 'For God did not send' }] }] },
    { label: 'Romans 5:8', error: 'The Bible text service responded 503.' }
  ];
  const calls = [];
  const panel = new PassagePanel(element, { fetchFn: async url => { calls.push(url); return jsonResponse(200, { passages }); } });
  await panel.load();
  const { '.passage-tabs': tabs, '.passage-scroll': scroll, '.passage-credit': credit } = element.parts;
  assert.deepEqual(calls, ['/api/videos/1/passages']);
  assert.equal(tabs.hidden, false);
  assert.deepEqual(tabs.children.map(b => [b.textContent, b.attrs['aria-selected']]), [['John 3:16–17', 'true'], ['Romans 5:8', 'false']]);
  assert.deepEqual(scroll.children.map(n => n.tagName), ['H2', 'H4', 'P', 'P']);
  const firstVerse = scroll.children[2];
  assert.equal(firstVerse.parts['.vnum'].textContent, 16);
  assert.equal(firstVerse.parts['.vtext'].textContent, 'For God so loved');
  assert.match(firstVerse.className, /para/);
  assert.equal(scroll.dataset.state, 'ready');
  assert.equal(scroll.scrollTop, 0);
  assert.match(credit.textContent, /Berean Standard Bible/);

  // clicking the second tab (event delegation on the tab list)
  tabs.listeners.click({ target: { closest: () => tabs.children[1] } });
  assert.deepEqual(tabs.children.map(b => b.attrs['aria-selected']), ['false', 'true']);
  assert.match(scroll.children[1].textContent, /503/);
  assert.equal(credit.hidden, true);
});

test('client panel: one retry with setTimeout, then a friendly message', async () => {
  const { PassagePanel } = await import('../public/js/passage.js');
  const element = fakePanel();
  let calls = 0;
  const panel = new PassagePanel(element, { retryDelayMs: 5, fetchFn: async () => { calls++; return jsonResponse(502, { error: 'down' }); } });
  const warn = console.warn; console.warn = () => {};
  try { await panel.load(); } finally { console.warn = warn; }
  assert.equal(calls, 2);
  const scroll = element.parts['.passage-scroll'];
  assert.equal(scroll.dataset.state, 'error');
  assert.match(scroll.children[0].textContent, /unavailable right now/);
});
