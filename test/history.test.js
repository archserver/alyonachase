'use strict';
// Visitor history in localStorage (public/js/history.js): viewed videos, the remembered
// /videos search, and the page markup those features hook into.
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryStorage, makeDataDir } = require('./helpers');
const { createApp } = require('../server');

const client = () => import('../public/js/history.js');
const DAY = 24 * 60 * 60 * 1000;

test('ViewHistory: first view returns null, repeat views return the earlier entry and count', async () => {
  const { ViewHistory, safeStorage, VIEWED_KEY } = await client();
  const backend = memoryStorage();
  let clock = Date.parse('2026-12-01T12:00:00Z');
  const history = new ViewHistory({ storage: safeStorage(backend), now: () => clock });

  assert.equal(history.record('7', 'Born again'), null, 'first visit');
  clock += DAY;
  const before = history.record(7, 'Born again');
  assert.deepEqual(before, { id: 7, title: 'Born again', firstViewed: clock - DAY, lastViewed: clock - DAY, views: 1 });
  assert.deepEqual(history.get(7), { id: 7, title: 'Born again', firstViewed: clock - DAY, lastViewed: clock, views: 2 });
  assert.equal(history.has('7'), true);
  assert.equal(history.has(8), false);
  assert.equal(JSON.parse(backend.getItem(VIEWED_KEY)).length, 1, 'stored as JSON under vm:viewed');
  assert.equal(history.record('abc', 'x'), null, 'ignores non-numeric ids');
});

test('ViewHistory: most recent first, capped, clearable, and fine when storage is blocked', async () => {
  const { ViewHistory, safeStorage } = await client();
  let clock = 0;
  const history = new ViewHistory({ storage: safeStorage(memoryStorage()), limit: 3, now: () => ++clock });
  [1, 2, 3, 4].forEach(id => history.record(id, `V${id}`));
  assert.deepEqual(history.all().map(e => e.id), [4, 3, 2], 'oldest dropped at the limit');
  history.record(2, 'V2');
  assert.deepEqual(history.recent(2).map(e => e.id), [2, 4], 'a repeat view moves to the front');
  history.clear();
  assert.deepEqual(history.all(), []);

  const blocked = new ViewHistory({ storage: safeStorage(memoryStorage({ blocked: true })) });
  assert.equal(blocked.record(1, 'x'), null);
  assert.deepEqual(blocked.recent(), []);
});

test('SearchMemory: saves without the page number; a blank search forgets it', async () => {
  const { SearchMemory, safeStorage, SEARCH_KEY } = await client();
  const backend = memoryStorage();
  const memory = new SearchMemory({ storage: safeStorage(backend), now: () => 42 });
  assert.equal(memory.save('?book=43&sort=newest&page=3&q=', 'John · newest first'), 'book=43&sort=newest');
  assert.deepEqual(memory.load(), { query: 'book=43&sort=newest', label: 'John · newest first', savedAt: 42 });
  assert.ok(backend.getItem(SEARCH_KEY));
  memory.save('?page=2');
  assert.equal(memory.load(), null);
});

test('SearchMemory.shouldRestore: only a bare /videos reached from another page', async () => {
  const { SearchMemory, safeStorage } = await client();
  const memory = new SearchMemory({ storage: safeStorage(memoryStorage()) });
  const at = (path, search = '') => ({ origin: 'https://site.test', pathname: path, search });
  assert.equal(memory.shouldRestore(at('/videos'), 'https://site.test/'), false, 'nothing saved yet');

  memory.save('?tag=hope');
  assert.equal(memory.shouldRestore(at('/videos'), 'https://site.test/'), true, 'from the home page');
  assert.equal(memory.shouldRestore(at('/videos'), ''), true, 'typed address or bookmark');
  assert.equal(memory.shouldRestore(at('/videos'), 'https://site.test/videos/4'), true, 'from a video page');
  assert.equal(memory.shouldRestore(at('/videos'), 'https://site.test/videos?tag=hope'), false, 'they just cleared filters');
  assert.equal(memory.shouldRestore(at('/videos', '?book=1'), 'https://site.test/'), false, 'already has a search');
  assert.equal(memory.shouldRestore(at('/books'), ''), false, 'other pages');
});

// ---------- page wiring with small fakes ----------
function fakeEl(extra = {}) {
  return { hidden: true, dataset: {}, children: [], textContent: '', listeners: {},
    replaceChildren(...kids) { this.children = kids; }, addEventListener(t, fn) { this.listeners[t] = fn; }, ...extra };
}

test('video page: records the view and shows the banner on a repeat visit', async () => {
  const { initVideoPage, ViewHistory, safeStorage } = await client();
  const history = new ViewHistory({ storage: safeStorage(memoryStorage()), now: () => Date.parse('2026-12-03T12:00:00Z') });
  const text = { textContent: '' };
  const banner = fakeEl();
  const doc = {
    querySelector: s => ({
      'article.video-detail[data-video-id]': { dataset: { videoId: '4', videoTitle: 'Shepherd psalm' } },
      '[data-viewed-banner]': banner,
      '#viewed-banner-template': { content: { firstElementChild: { cloneNode: () => ({ querySelector: () => text }) } } }
    })[s]
  };
  initVideoPage(doc, history);
  assert.equal(banner.hidden, true, 'no banner on the first visit');
  initVideoPage(doc, history);
  assert.equal(banner.hidden, false);
  assert.match(text.textContent, /^You've watched this before · last viewed Dec 3 · 2 views$/);
});

test('/videos: saves the search, restores it from elsewhere, and forgets it when cleared', async () => {
  const { initSearchMemory, SearchMemory, safeStorage } = await client();
  const memory = new SearchMemory({ storage: safeStorage(memoryStorage()) });
  const label = { textContent: '' };
  const clearLink = fakeEl();
  const notice = fakeEl({ querySelector: s => ({ '.restored-label': label, '[data-clear-search]': clearLink })[s] });
  const page = (search, referrer, searchLabel = '') => {
    const replaced = [];
    const win = {
      location: { origin: 'https://site.test', pathname: '/videos', search, replace: u => replaced.push(u) },
      history: { replaceState: (a, b, u) => replaced.push('state:' + u) }
    };
    const doc = { referrer, querySelector: s => ({ '[data-search-memory]': { dataset: { searchLabel } }, '[data-restored]': notice })[s] };
    return { redirected: initSearchMemory(doc, memory, win), replaced };
  };

  page('?book=43&sort=newest&page=2', 'https://site.test/videos', 'John · newest first');
  assert.equal(memory.load().query, 'book=43&sort=newest');

  const back = page('', 'https://site.test/');
  assert.equal(back.redirected, true);
  assert.deepEqual(back.replaced, ['/videos?book=43&sort=newest&restored=1']);

  const shown = page('?book=43&sort=newest&restored=1', 'https://site.test/', 'John · newest first');
  assert.equal(notice.hidden, false);
  assert.equal(label.textContent, 'John · newest first');
  assert.deepEqual(shown.replaced, ['state:/videos?book=43&sort=newest'], 'address bar tidied');
  clearLink.listeners.click();
  assert.equal(memory.load(), null, '"Start a new search" forgets it');

  memory.save('?tag=hope');
  page('', 'https://site.test/videos?tag=hope');
  assert.equal(memory.load(), null, 'clearing the filters on /videos forgets it too');
});

test('pages with only video cards (home, /videos) record nothing as viewed', async () => {
  const { initVideoPage, ViewHistory, safeStorage } = await client();
  const history = new ViewHistory({ storage: safeStorage(memoryStorage()) });
  const featuredCard = { dataset: { videoId: '2' } };
  // a card matches article[data-video-id] but is not the video page
  const doc = { querySelector: s => (s === 'article[data-video-id]' ? featuredCard : null) };
  initVideoPage(doc, history);
  assert.deepEqual(history.all(), [], 'showing a card is not watching it');
});

test('home: Recently viewed refreshes when run again (Back button) and wires Clear once', async () => {
  const { initRecentList, ViewHistory, safeStorage } = await client();
  const history = new ViewHistory({ storage: safeStorage(memoryStorage()) });
  let clicks = 0;
  const button = { dataset: {}, addEventListener: (type, fn) => { clicks++; button.click = fn; } };
  const list = fakeEl();
  const row = () => {
    const link = {}, when = {};
    return { link, when, querySelector: s => (s === '.recent-link' ? link : when) };
  };
  const template = { content: { firstElementChild: { cloneNode: row } } };
  const section = fakeEl({ querySelector: s => ({ '[data-recent-list]': list, '#recent-template': template, '[data-clear-history]': button })[s] });
  const doc = { querySelector: s => (s === '[data-recent]' ? section : null), querySelectorAll: () => [] };

  initRecentList(doc, history);
  assert.equal(section.hidden, true, 'hidden with no history');
  history.record(4, 'Shepherd psalm');
  initRecentList(doc, history); // what pageshow does after Back
  assert.equal(section.hidden, false);
  assert.equal(list.children[0].link.textContent, 'Shepherd psalm');
  assert.equal(clicks, 1, 'Clear history wired only once');
  button.click();
  assert.equal(section.hidden, true);
  assert.deepEqual(history.all(), []);
});

// ---------- markup ----------
test('pages carry the hooks for viewed videos and the remembered search', async () => {
  const app = createApp({ dataDir: makeDataDir(), quiet: true });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const html = async p => (await fetch(base + p)).text();
  try {
    const detail = await html('/videos/1');
    assert.match(detail, /<article class="video-detail card" data-video-id="1" data-video-title="Born again">/);
    assert.match(detail, /data-viewed-banner aria-live="polite" hidden/);
    assert.match(detail, /<template id="viewed-banner-template">/);

    const home = await html('/');
    assert.match(home, /<section class="card recent" data-recent hidden>/);
    assert.match(home, /<template id="recent-template">/);
    assert.match(home, /data-clear-history/);

    const list = await html('/videos?book=43&sort=newest');
    assert.match(list, /<div data-search-memory data-search-label="John · newest first">/);
    assert.match(list, /data-restored hidden/);
    assert.match(list, /<a href="\/videos" data-clear-search>Start a new search<\/a>/);
    assert.equal((await fetch(base + '/videos?restored=1')).status, 200, 'the restored flag is ignored by the server');
  } finally { server.close(); }
});
