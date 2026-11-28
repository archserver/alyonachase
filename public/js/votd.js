/*
 * Verse of the day: browser side.
 * The server renders the card with the scheduled verse in data-* attributes
 * (data-ref, data-translation, data-date). This module fetches the verse text from
 * bible-api.com in the background, caches it in localStorage, and fills in the card.
 * The page never waits on the API; if the API is slow or down, the card retries a
 * few times and then shows a friendly fallback.
 */

export const PREVIEW_CHARS = 160; // preview length when the verse is long
export const TRUNCATE_OVER = 180; // only shorten verses longer than this (avoid hiding a few words)
const API_BASE = 'https://bible-api.com/';
const CACHE_PREFIX = 'votd:';
const CACHE_LIMIT = 30; // verse texts kept in localStorage

/** Split long text into a preview cut at a word boundary. */
export function preview(full) {
  if (full.length <= TRUNCATE_OVER) return { text: full, rest: '', truncated: false };
  let text = full.slice(0, PREVIEW_CHARS);
  const lastSpace = text.lastIndexOf(' ');
  if (lastSpace > PREVIEW_CHARS / 2) text = text.slice(0, lastSpace);
  text = text.replace(/[\s,;:]+$/, '');
  return { text, rest: full.slice(text.length).replace(/^[\s,;:]+/, ''), truncated: true };
}

/**
 * Safe localStorage wrapper (closure over the real storage). Every call is try/catch'd because
 * storage can be missing or blocked (private windows, disabled cookies); the site still works.
 */
export function createCache(backend = globalThis.localStorage, prefix = CACHE_PREFIX, limit = CACHE_LIMIT) {
  const read = key => {
    try { return JSON.parse(backend.getItem(prefix + key)); } catch { return null; }
  };
  const keys = () => {
    try { return Array.from({ length: backend.length }, (_, i) => backend.key(i)).filter(k => k && k.startsWith(prefix)); } catch { return []; }
  };
  const write = (key, value) => {
    try {
      backend.setItem(prefix + key, JSON.stringify({ ...value, saved: Date.now() }));
      // keep only the newest `limit` entries
      const entries = keys().map(k => [k, (read(k.slice(prefix.length)) || {}).saved || 0]);
      entries.sort((a, b) => b[1] - a[1]).slice(limit).forEach(([k]) => backend.removeItem(k));
    } catch { /* storage full or blocked: just don't cache */ }
  };
  return { read, write, keys };
}

/** Fetches verse text from bible-api.com with a timeout, using the cache first. */
export class VerseTextService {
  constructor({ fetchFn = globalThis.fetch.bind(globalThis), cache = createCache(), timeoutMs = 4000 } = {}) {
    this.fetchFn = fetchFn;
    this.cache = cache;
    this.timeoutMs = timeoutMs;
  }

  cacheKey(ref, translation) { return `${translation}|${ref}`; }

  /** Resolves to { text, translation_name, fromCache }. Throws on network/API failure. */
  async getText(ref, translation = 'kjv') {
    const key = this.cacheKey(ref, translation);
    const cached = this.cache.read(key);
    if (cached && cached.text) return { ...cached, fromCache: true };

    const url = `${API_BASE}${encodeURIComponent(ref)}?translation=${encodeURIComponent(translation)}`;
    const response = await this.fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) throw new Error(`bible-api.com responded ${response.status}`);
    const data = await response.json();
    const text = String(data.text || '').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('bible-api.com returned no text');
    const result = { text, translation_name: data.translation_name || translation.toUpperCase() };
    this.cache.write(key, result);
    return { ...result, fromCache: false };
  }
}

/** The verse-of-the-day card: <section data-votd data-ref="John 3:16" data-translation="kjv">. */
export class VerseOfTheDay {
  constructor(element, { service = new VerseTextService(), retries = 2, retryDelayMs = 5000 } = {}) {
    this.el = element;
    this.service = service;
    this.retries = retries;
    this.retryDelayMs = retryDelayMs;
    this.textEl = element.querySelector('[data-votd-text]');
    this.toggleBtn = element.querySelector('[data-votd-toggle]');
    this.translationEl = element.querySelector('[data-votd-translation]');
    this.toggleBtn?.addEventListener('click', () => this.toggle());
  }

  /** Load the text in the background; retries with setTimeout before giving up. */
  async load(attempt = 0) {
    const { ref, translation } = this.el.dataset;
    this.el.dataset.state = 'loading';
    try {
      const { text, translation_name: name } = await this.service.getText(ref, translation);
      this.render(text, name);
    } catch (error) {
      if (attempt < this.retries) {
        // wait, then try again (recursion with a stop condition: attempt < retries)
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * (attempt + 1)));
        return this.load(attempt + 1);
      }
      console.warn('Verse of the day unavailable:', error.message);
      this.renderUnavailable();
    }
  }

  render(full, translationName) {
    const { text, rest, truncated } = preview(full);
    this.full = full;
    this.parts = { text, rest };
    this.textEl.textContent = truncated ? `${text}…` : text;
    this.expanded = false;
    if (this.toggleBtn) this.toggleBtn.hidden = !truncated;
    if (this.translationEl) {
      this.translationEl.hidden = false;
      this.translationEl.title = translationName || '';
    }
    this.el.dataset.state = 'ready';
  }

  renderUnavailable() {
    this.textEl.textContent = 'The verse text is temporarily unavailable. Please check back soon.';
    this.el.dataset.state = 'error';
  }

  toggle() {
    if (!this.parts) return;
    this.expanded = !this.expanded;
    this.textEl.textContent = this.expanded ? this.full : `${this.parts.text}…`;
    this.toggleBtn.textContent = this.expanded ? 'Show less ▴' : 'Show full verse ▾';
    this.toggleBtn.setAttribute('aria-expanded', String(this.expanded));
  }
}
