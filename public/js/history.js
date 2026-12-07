/*
 * Local Storage for visitor's browser experience
 *   vm:viewed      the videos this visitor has opened: [{ id, title, firstViewed, lastViewed, views }]
 *   vm:lastSearch  their most recent /videos search, filters and sort: { query, label, savedAt }
 * Used for the "You've watched this before" banner, the "Viewed" badges, the home page's
 * "Recently viewed" list, and reloading the last search when they come back to /videos.
 * If Local Storage cis blocked (private windows, strict settings), every call is wrapped and
 * the pages work
 */

export const VIEWED_KEY = 'vm:viewed';
export const SEARCH_KEY = 'vm:lastSearch';
export const VIEWED_LIMIT = 50;

/** JSON read/write/remove over localStorage (closure over the backend), never throwing. */
export function safeStorage(backend = globalThis.localStorage) {
  return {
    read(key) {
      try { return JSON.parse(backend.getItem(key)); } catch { return null; }
    },
    write(key, value) {
      try { backend.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    },
    remove(key) {
      try { backend.removeItem(key); } catch { /* blocked: nothing to remove */ }
    }
  };
}

/** The list of videos this visitor has opened, most recent first. */
export class ViewHistory {
  constructor({ storage = safeStorage(), limit = VIEWED_LIMIT, now = Date.now } = {}) {
    this.storage = storage;
    this.limit = limit;
    this.now = now;
  }

  /** All entries; anything malformed in storage is ignored. */
  all() {
    const list = this.storage.read(VIEWED_KEY);
    return Array.isArray(list) ? list.filter(e => e && Number.isInteger(e.id)) : [];
  }

  get(id) { return this.all().find(e => e.id === Number(id)) || null; }
  has(id) { return Boolean(this.get(id)); }
  recent(count = 5) { return this.all().slice(0, count); }
  clear() { this.storage.remove(VIEWED_KEY); }

  /**
   * Record that the visitor opened video `id`. Moves it to the front and keeps the newest
   * `limit` entries. Returns the entry as it was BEFORE this visit (null on a first visit).
   */
  record(id, title) {
    const videoId = Number(id);
    if (!Number.isInteger(videoId)) return null;
    const list = this.all();
    const previous = list.find(e => e.id === videoId) || null;
    const time = this.now();
    const entry = previous
      ? { ...previous, title: title || previous.title, lastViewed: time, views: (previous.views || 1) + 1 }
      : { id: videoId, title: title || `Video ${videoId}`, firstViewed: time, lastViewed: time, views: 1 };
    this.storage.write(VIEWED_KEY, [entry, ...list.filter(e => e.id !== videoId)].slice(0, this.limit));
    return previous;
  }
}

/** The visitor's most recent /videos search (query string without the page number). */
export class SearchMemory {
  constructor({ storage = safeStorage(), now = Date.now } = {}) {
    this.storage = storage;
    this.now = now;
  }

  /** Normalize a query string: drop the page number and empty values. */
  static clean(search) {
    const params = new URLSearchParams(search);
    params.delete('page');
    for (const [key, value] of [...params]) if (!value.trim()) params.delete(key);
    return params.toString();
  }

  /** Save a search; a blank one forgets the saved search. Returns the saved query. */
  save(search, label = '') {
    const query = SearchMemory.clean(search);
    if (!query) { this.clear(); return ''; }
    this.storage.write(SEARCH_KEY, { query, label, savedAt: this.now() });
    return query;
  }

  load() {
    const saved = this.storage.read(SEARCH_KEY);
    return saved && typeof saved.query === 'string' && saved.query ? saved : null;
  }

  clear() { this.storage.remove(SEARCH_KEY); }

  /**
   * Restore the saved search only when the visitor lands on a bare /videos from somewhere
   * else (the nav link, the home page, a bookmark). Coming from another /videos page means
   * they just cleared or removed filters, so their choice wins.
   */
  shouldRestore(location, referrer) {
    if (location.pathname !== '/videos' || SearchMemory.clean(location.search)) return false;
    if (!this.load()) return false;
    return !SearchMemory.fromVideoList(location, referrer);
  }

  /** True when `referrer` is a /videos page on this same site. */
  static fromVideoList(location, referrer) {
    try {
      const from = new URL(referrer);
      return from.origin === location.origin && from.pathname === '/videos';
    } catch {
      return false; // no referrer (typed address, bookmark)
    }
  }
}

/** "Dec 3" (or "Dec 3, 2025" when it isn't this year). */
export function shortDate(time, now = Date.now()) {
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** The banner text for a video seen before (`previous` is the entry before this visit). */
export function viewedMessage(previous, now = Date.now()) {
  const views = (previous.views || 1) + 1;
  return `You've watched this before · last viewed ${shortDate(previous.lastViewed, now)} · ${views} views`;
}

// ---------- page wiring (each runs only when its element is on the page) ----------

/** Video page: record the view; show the banner if they've opened it before. */
export function initVideoPage(doc = document, history = new ViewHistory()) {
  // Only the video page itself counts as a view. Video cards also carry data-video-id,
  // so a card on the home page or /videos must not be recorded just by being shown.
  const article = doc.querySelector('article.video-detail[data-video-id]');
  if (!article) return;
  const previous = history.record(article.dataset.videoId, article.dataset.videoTitle);
  const banner = doc.querySelector('[data-viewed-banner]');
  const template = doc.querySelector('#viewed-banner-template');
  if (!previous || !banner || !template) return;
  const content = template.content.firstElementChild.cloneNode(true);
  content.querySelector('.viewed-text').textContent = viewedMessage(previous);
  banner.replaceChildren(content);
  banner.hidden = false;
}

/** Any list of video cards: add a "✓ Viewed" badge to the ones this visitor has opened. */
export function markViewedCards(doc = document, history = new ViewHistory()) {
  const seen = new Map(history.all().map(e => [e.id, e]));
  doc.querySelectorAll('.video-card[data-video-id]').forEach(card => {
    const entry = seen.get(Number(card.dataset.videoId));
    if (!entry || card.querySelector('.viewed-badge')) return;
    const badge = doc.createElement('span');
    badge.className = 'viewed-badge';
    badge.textContent = '✓ Viewed';
    badge.title = `Last viewed ${shortDate(entry.lastViewed)}`;
    (card.querySelector('.poster') || card).append(badge);
  });
}

/** Home page: the "Recently viewed" list, with a button to clear the history. */
export function initRecentList(doc = document, history = new ViewHistory(), count = 5) {
  const section = doc.querySelector('[data-recent]');
  if (!section) return;
  const list = section.querySelector('[data-recent-list]');
  const template = section.querySelector('#recent-template');
  const render = () => {
    const entries = history.recent(count);
    section.hidden = entries.length === 0;
    list.replaceChildren(...entries.map(entry => {
      const row = template.content.firstElementChild.cloneNode(true);
      const link = row.querySelector('.recent-link');
      link.href = `/videos/${entry.id}`;
      link.textContent = entry.title;
      row.querySelector('.recent-when').textContent = `viewed ${shortDate(entry.lastViewed)}${entry.views > 1 ? ` · ${entry.views} times` : ''}`;
      return row;
    }));
  };
  // This also runs again when Back shows the saved page, so wire the button only once.
  const clearButton = section.querySelector('[data-clear-history]');
  if (clearButton && !clearButton.dataset.wired) {
    clearButton.dataset.wired = 'true';
    clearButton.addEventListener('click', () => {
      history.clear();
      render();
      doc.querySelectorAll('.viewed-badge').forEach(badge => badge.remove());
    });
  }
  render();
}

/**
 * /videos: remember the current search, or bring back the last one when the visitor
 * returns to the plain list from another page. Returns true when it redirected.
 */
export function initSearchMemory(doc = document, memory = new SearchMemory(), win = globalThis.window) {
  const wrapper = doc.querySelector('[data-search-memory]');
  if (!wrapper) return false;
  const { location } = win;

  if (memory.shouldRestore(location, doc.referrer)) {
    location.replace(`/videos?${memory.load().query}&restored=1`);
    return true;
  }
  const params = new URLSearchParams(location.search);
  const restored = params.get('restored') === '1';
  params.delete('restored');
  if (SearchMemory.clean(params)) memory.save(params, wrapper.dataset.searchLabel || '');
  else memory.clear(); // they cleared their filters on purpose

  const notice = doc.querySelector('[data-restored]');
  if (restored && notice) {
    notice.querySelector('.restored-label').textContent = wrapper.dataset.searchLabel || 'your filters';
    notice.hidden = false;
    // tidy the address bar (no "restored=1"), keeping the search itself
    win.history?.replaceState(null, '', `/videos${params.toString() ? `?${params}` : ''}`);
  }
  notice?.querySelector('[data-clear-search]')?.addEventListener('click', () => memory.clear());
  return false;
}

/** Run everything that applies to this page. */
export function initHistory(doc = document) {
  if (initSearchMemory(doc)) return; // about to load the restored search
  initVideoPage(doc);
  markViewedCards(doc);
  initRecentList(doc);
}
