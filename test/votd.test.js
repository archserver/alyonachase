'use strict';
// Verse of the day: server schedule (lib/votd.js) and browser module (public/js/votd.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, scripture, sampleVideos, makeDataDir, fakeFetch } = require('./helpers');
const { createStore } = require('../lib/store');
const { createVotd, localDate } = require('../lib/votd');

const realConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'votd.json'), 'utf8'));
const at = iso => () => new Date(iso);
function schedule({ config, now = at('2026-06-15T16:00:00Z'), videos = [] } = {}) {
  const store = createStore(makeDataDir(config ? { 'votd.json': config } : {}));
  const clock = { now };
  const votd = createVotd({ store, scripture, now: () => clock.now(), getVideos: () => videos });
  return { votd, clock };
}

// ---------- server: schedule ----------

test('votd.json: every verse and override is a valid reference, at least one per day, no duplicates', () => {
  assert.ok(realConfig.verses.length >= 366, `${realConfig.verses.length} verses`);
  assert.equal(new Set(realConfig.verses).size, realConfig.verses.length, 'duplicates');
  for (const r of realConfig.verses) assert.ok(scripture.parse(r), r);
  for (const [k, o] of Object.entries(realConfig.dates)) {
    assert.match(k, /^(\d{4}-)?\d{2}-\d{2}$/);
    assert.ok(scripture.parse(o.ref), o.ref);
  }
  assert.doesNotThrow(() => localDate(realConfig.timezone, new Date()));
});

test('date uses the site time zone, not UTC', () => {
  // 03:00 UTC on the 29th is still the evening of the 28th in New York
  assert.equal(localDate('America/New_York', new Date('2026-11-29T03:00:00Z')), '2026-11-28');
  assert.equal(localDate('UTC', new Date('2026-11-29T03:00:00Z')), '2026-11-29');
  const { votd } = schedule({ now: at('2026-11-29T03:00:00Z') });
  assert.equal(votd.get().date, '2026-11-28');
});

test('rotation: consecutive days get consecutive verses and the list cycles', () => {
  const list = ['John 3:16', 'Psalm 23:1', 'Romans 8:28'];
  const { votd } = schedule({ config: { ...realConfig, dates: {}, verses: list } });
  const seq = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04'].map(d => votd.entryFor(d).ref);
  const i = list.indexOf(seq[0]);
  assert.ok(i >= 0);
  assert.deepEqual(seq, [0, 1, 2, 3].map(n => list[(i + n) % 3]));
});

test('overrides: exact date beats yearly MM-DD beats rotation', () => {
  const { votd } = schedule({ config: { ...realConfig, dates: {
    '12-25': { ref: 'Luke 2:11', message: 'Merry Christmas!' },
    '2026-12-25': { ref: 'Isaiah 9:6', message: 'Special' }
  } } });
  assert.equal(votd.entryFor('2027-12-25').ref, 'Luke 2:11');
  assert.equal(votd.entryFor('2026-12-25').ref, 'Isaiah 9:6');
  assert.ok(realConfig.verses.includes(votd.entryFor('2026-12-24').ref));
});

test('get(): reference, translation and message for the page', () => {
  const { votd } = schedule({ config: { ...realConfig, dates: { '06-15': { ref: 'Lamentations 3:22-23', message: 'Hi' } } } });
  const d = votd.get();
  assert.equal(d.ref, 'Lamentations 3:22-23');
  assert.equal(d.reference, 'Lamentations 3:22–23');
  assert.equal(d.translation, 'kjv');
  assert.equal(d.translation_label, 'KJV');
  assert.equal(d.message, 'Hi');
});

test('related video: a video covering the verse, or the video_id override', () => {
  const videos = sampleVideos(); // "Born again" (John 3:1-21) and "God so loved" (John 3:16, newest)
  const { votd, clock } = schedule({ videos, config: { ...realConfig, dates: {
    '06-15': { ref: 'John 3:16' }, '06-16': { ref: 'Ephesians 6:11' }, '06-17': { ref: 'Amos 5:24' }, '06-18': { ref: 'Amos 5:24', video_id: 3 }
  } } });
  assert.equal(votd.get().video.title, 'God so loved');
  clock.now = at('2026-06-16T16:00:00Z');
  assert.equal(votd.get().video.title, 'Armor of God');
  clock.now = at('2026-06-17T16:00:00Z');
  assert.equal(votd.get().video, null);
  clock.now = at('2026-06-18T16:00:00Z');
  assert.equal(votd.get().video.title, 'The Good Shepherd');
});

test('SITE_TIMEZONE env var overrides votd.json; bad zone fails at startup', () => {
  process.env.SITE_TIMEZONE = 'America/Los_Angeles';
  try { assert.equal(schedule().votd.timeZone, 'America/Los_Angeles'); }
  finally { delete process.env.SITE_TIMEZONE; }
  assert.throws(() => schedule({ config: { ...realConfig, timezone: 'Not/AZone' } }), RangeError);
});

// ---------- browser: public/js/votd.js ----------

const client = () => import('../public/js/votd.js');

/** In-memory stand-in for localStorage. `blocked` makes every call throw (private mode). */
function memoryStorage({ blocked = false } = {}) {
  const map = new Map();
  const guard = fn => (...a) => { if (blocked) throw new Error('SecurityError'); return fn(...a); };
  return {
    getItem: guard(k => (map.has(k) ? map.get(k) : null)),
    setItem: guard((k, v) => { map.set(k, String(v)); }),
    removeItem: guard(k => { map.delete(k); }),
    key: guard(i => [...map.keys()][i] ?? null),
    get length() { if (blocked) throw new Error('SecurityError'); return map.size; },
    map
  };
}

/** Minimal stand-in for the card element rendered by views.js. */
function fakeCard(ref = 'John 3:16') {
  const node = () => ({ textContent: '', hidden: true, title: '', attrs: {}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, fn) { this.listeners[t] = fn; } });
  const parts = { '[data-votd-text]': node(), '[data-votd-toggle]': node(), '[data-votd-translation]': node() };
  return { dataset: { ref, translation: 'kjv', state: 'loading' }, querySelector: s => parts[s], parts };
}

test('client preview: long verses cut at a word boundary; short ones untouched', async () => {
  const { preview, PREVIEW_CHARS, TRUNCATE_OVER } = await client();
  const short = 'a'.repeat(TRUNCATE_OVER);
  assert.deepEqual(preview(short), { text: short, rest: '', truncated: false });
  const long = Array.from({ length: 60 }, (_, i) => 'word' + i).join(' ');
  const p = preview(long);
  assert.equal(p.truncated, true);
  assert.ok(p.text.length <= PREVIEW_CHARS);
  assert.equal(`${p.text} ${p.rest}`, long, 'preview + rest rebuild the full verse');
});

test('client service: fetches once with GET, then serves from localStorage', async () => {
  const { VerseTextService, createCache } = await client();
  const storage = memoryStorage();
  const fetchFn = fakeFetch('ok');
  const svc = new VerseTextService({ fetchFn, cache: createCache(storage) });
  const a = await svc.getText('John 3:16', 'kjv');
  assert.equal(a.text, 'Text of John 3:16.');
  assert.equal(a.fromCache, false);
  assert.match(fetchFn.calls[0], /^https:\/\/bible-api\.com\/John%203%3A16\?translation=kjv$/);
  const b = await new VerseTextService({ fetchFn, cache: createCache(storage) }).getText('John 3:16', 'kjv');
  assert.equal(b.fromCache, true);
  assert.equal(fetchFn.calls.length, 1);
});

test('client service: errors on API failure and on timeout', async () => {
  const { VerseTextService, createCache } = await client();
  const failing = new VerseTextService({ fetchFn: fakeFetch('fail'), cache: createCache(memoryStorage()) });
  await assert.rejects(failing.getText('John 3:16'), /503/);
  const hanging = new VerseTextService({ fetchFn: fakeFetch('hang'), cache: createCache(memoryStorage()), timeoutMs: 50 });
  const t0 = Date.now();
  await assert.rejects(hanging.getText('John 3:16'), /timeout|abort/i);
  assert.ok(Date.now() - t0 < 2000);
});

test('client cache: works when storage is blocked, and keeps only the newest entries', async () => {
  const { VerseTextService, createCache } = await client();
  const svc = new VerseTextService({ fetchFn: fakeFetch('ok'), cache: createCache(memoryStorage({ blocked: true })) });
  assert.equal((await svc.getText('Psalm 23:1')).text, 'Text of Psalm 23:1.');
  const storage = memoryStorage();
  const cache = createCache(storage, 'votd:', 3);
  for (let i = 1; i <= 5; i++) { cache.write('k' + i, { text: 't' + i }); await new Promise(r => setTimeout(r, 2)); }
  assert.deepEqual(cache.keys().sort(), ['votd:k3', 'votd:k4', 'votd:k5']);
});

test('client card: loads text, shows translation, and toggles a long verse', async () => {
  const { VerseOfTheDay, VerseTextService, createCache } = await client();
  const fetchFn = fakeFetch('ok');
  fetchFn.text = 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose. '.repeat(2);
  const card = fakeCard('Romans 8:28');
  const votd = new VerseOfTheDay(card, { service: new VerseTextService({ fetchFn, cache: createCache(memoryStorage()) }) });
  await votd.load();
  const { '[data-votd-text]': text, '[data-votd-toggle]': btn, '[data-votd-translation]': tr } = card.parts;
  assert.equal(card.dataset.state, 'ready');
  assert.match(text.textContent, /…$/);
  assert.equal(btn.hidden, false);
  assert.equal(tr.hidden, false);
  btn.listeners.click();
  assert.equal(text.textContent, fetchFn.text.replace(/\s+/g, ' ').trim());
  assert.equal(btn.attrs['aria-expanded'], 'true');
  btn.listeners.click();
  assert.match(text.textContent, /…$/);
});

test('client card: retries with setTimeout, then shows a fallback', async () => {
  const { VerseOfTheDay, VerseTextService, createCache } = await client();
  const fetchFn = fakeFetch('fail');
  const card = fakeCard();
  const votd = new VerseOfTheDay(card, { retries: 2, retryDelayMs: 5, service: new VerseTextService({ fetchFn, cache: createCache(memoryStorage()) }) });
  const warn = console.warn; console.warn = () => {};
  try { await votd.load(); } finally { console.warn = warn; }
  assert.equal(fetchFn.calls.length, 3, '1 try + 2 retries');
  assert.equal(card.dataset.state, 'error');
  assert.match(card.parts['[data-votd-text]'].textContent, /temporarily unavailable/);

  // recovers if the API comes back during the retries
  const flaky = fakeFetch('fail');
  const card2 = fakeCard();
  const v2 = new VerseOfTheDay(card2, { retries: 2, retryDelayMs: 5, service: new VerseTextService({ fetchFn: flaky, cache: createCache(memoryStorage()) }) });
  setTimeout(() => { flaky.mode = 'ok'; }, 2);
  await v2.load();
  assert.equal(card2.dataset.state, 'ready');
});

test('player: sizedSrc swaps in the box size and keeps the video link', async () => {
  const { sizedSrc } = await import('../public/js/player.js');
  const src = 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Freel%2F1&show_text=false&width=360&height=640';
  const out = new URL(sizedSrc(src, 300.4, 533.6));
  assert.equal(out.searchParams.get('width'), '300');
  assert.equal(out.searchParams.get('height'), '534');
  assert.equal(out.searchParams.get('href'), 'https://www.facebook.com/reel/1');
});
