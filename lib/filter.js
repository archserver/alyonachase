'use strict';
/*
 * Public video browsing: parse query-string filters, filter, sort, paginate.
 *
 * Query params (all optional, all combinable, all shareable):
 *   book=43  ch=3  vs=16      scripture (overlap match against any of a video's passages)
 *   testament=OT|NT
 *   subject=1
 *   presenter=1               (only offered when there is more than one presenter)
 *   tag=hope&tag=prayer       one or more tag slugs
 *   match=all|any             how multiple tags combine (default all)
 *   q=text                    title/description/subject/tag text, or a typed reference ("jn 3:16")
 *   sort=scripture|newest|oldest|subject|title
 *   page=2
 */

const SORTS = ['scripture', 'newest', 'oldest', 'subject', 'title'];
const PAGE_SIZE = 24;

const toArray = v => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const posInt = v => (/^\d+$/.test(String(v ?? '')) && +v > 0 ? +v : null);

function createFilter({ scripture, getSubjects, getTags, getPresenters = () => [] }) {
  const { byId } = scripture;

  /** Turn req.query into clean filter. Invalid values are dropped. */
  function parseQuery(query = {}) {
    const f = { book: null, ch: null, vs: null, testament: null, subject: null, presenter: null, tags: [], match: 'all', q: '', sort: 'scripture', page: 1 };
    const book = byId.get(posInt(query.book)) || (query.book ? scripture.findBook(String(query.book)) : null);
    if (book) {
      f.book = book.id;
      const ch = posInt(query.ch);
      if (ch && ch <= book.chapter_count) {
        f.ch = ch;
        const vs = posInt(query.vs);
        if (vs && vs <= book.verses[ch - 1]) f.vs = vs;
      }
    }
    if (query.testament === 'OT' || query.testament === 'NT') f.testament = query.testament;
    const subj = posInt(query.subject);
    if (subj && getSubjects().some(s => s.id === subj)) f.subject = subj;
    const pres = posInt(query.presenter);
    if (pres && getPresenters().some(p => p.id === pres)) f.presenter = pres;
    const known = new Set(getTags().map(t => t.slug));
    f.tags = [...new Set(toArray(query.tag).map(String).filter(t => known.has(t)))];
    if (query.match === 'any') f.match = 'any';
    f.q = String(query.q || '').trim().slice(0, 200);
    if (SORTS.includes(query.sort)) f.sort = query.sort;
    f.page = posInt(query.page) || 1;
    return f;
  }

  /** The scripture query for overlap matching, or null. */
  function scriptureQuery(f) {
    if (!f.book) return null;
    return { book_id: f.book, chapter_start: f.ch, verse_start: f.vs, chapter_end: null, verse_end: null };
  }

  const subjectName = v => (getSubjects().find(s => s.id === v.subject_id) || {}).name || '';
  const tagName = slug => (getTags().find(t => t.slug === slug) || {}).name || slug;
  /** A video with no presenter_id is by the first (main) presenter. */
  const presenterOf = v => v.presenter_id ?? (getPresenters()[0] || {}).id ?? null;
  const primarySortKey = v => scripture.sortKey((v.scriptures || [])[0]);

  function matchesText(v, needle, refs) {
    if (refs && (v.scriptures || []).some(r => refs.some(q => scripture.overlaps(r, q)))) return true;
    const hay = [v.title, v.description, subjectName(v), ...(v.tags || []).map(tagName), ...(v.tags || []),
      ...(v.scriptures || []).map(scripture.format)].join('\n').toLowerCase();
    return hay.includes(needle);
  }

  /** Typed-reference detection for the search box: "jn 3:16", "Romans", "Ps 23; John 10". */
  function searchRefs(q) {
    if (!q) return null;
    const refs = scripture.parse(q);
    if (refs) return refs;
    const book = scripture.parseBook(q);
    return book ? [{ book_id: book.id, chapter_start: null, verse_start: null, chapter_end: null, verse_end: null }] : null;
  }

  function apply(videos, f) {
    const sq = scriptureQuery(f);
    const refs = searchRefs(f.q);
    const needle = f.q.toLowerCase();
    let list = videos.filter(v => {
      const scr = v.scriptures || [];
      if (sq && !scr.some(r => scripture.overlaps(r, sq))) return false;
      if (f.testament && !scr.some(r => (byId.get(r.book_id) || {}).testament === f.testament)) return false;
      if (f.subject && v.subject_id !== f.subject) return false;
      if (f.presenter && presenterOf(v) !== f.presenter) return false;
      if (f.tags.length) {
        const has = t => (v.tags || []).includes(t);
        if (f.match === 'any' ? !f.tags.some(has) : !f.tags.every(has)) return false;
      }
      if (needle && !matchesText(v, needle, refs)) return false;
      return true;
    });

    const byScripture = (a, b) => primarySortKey(a) - primarySortKey(b);
    const byTitle = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
    const sorters = {
      scripture: (a, b) => byScripture(a, b) || byTitle(a, b),
      newest: (a, b) => (b.published_at || 0) - (a.published_at || 0) || byTitle(a, b),
      oldest: (a, b) => (a.published_at || 0) - (b.published_at || 0) || byTitle(a, b),
      subject: (a, b) => {
        const sa = subjectName(a), sb = subjectName(b);
        if (!sa !== !sb) return sa ? -1 : 1; // videos without a subject go last
        return sa.localeCompare(sb) || byScripture(a, b) || byTitle(a, b);
      },
      title: (a, b) => byTitle(a, b) || byScripture(a, b)
    };
    list = list.slice().sort(sorters[f.sort]);

    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(f.page, pages);
    return { list: list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total, page, pages, searchRefs: refs };
  }

  /** Build a /videos URL from filters, with overrides (null removes a key). */
  function url(f, over = {}) {
    const m = { ...f, ...over };
    const p = new URLSearchParams();
    if (m.book) p.set('book', m.book);
    if (m.book && m.ch) p.set('ch', m.ch);
    if (m.book && m.ch && m.vs) p.set('vs', m.vs);
    if (m.testament) p.set('testament', m.testament);
    if (m.subject) p.set('subject', m.subject);
    if (m.presenter) p.set('presenter', m.presenter);
    for (const t of m.tags || []) p.append('tag', t);
    if ((m.tags || []).length > 1 && m.match === 'any') p.set('match', 'any');
    if (m.q) p.set('q', m.q);
    if (m.sort && m.sort !== 'scripture') p.set('sort', m.sort);
    if (m.page && m.page > 1) p.set('page', m.page);
    const s = p.toString();
    return '/videos' + (s ? '?' + s : '');
  }

  /** Active-filter chips: [{ label, href (URL with that filter removed) }]. */
  function activeChips(f) {
    const chips = [];
    const base = { ...f, page: 1 };
    if (f.book) {
      const b = byId.get(f.book);
      const label = f.vs ? `${b.name} ${f.ch}:${f.vs}` : f.ch ? `${b.name} ${f.ch}` : b.name;
      chips.push({ label, href: url(base, { book: null, ch: null, vs: null }) });
    }
    if (f.testament) chips.push({ label: f.testament === 'OT' ? 'Old Testament' : 'New Testament', href: url(base, { testament: null }) });
    if (f.subject) {
      const s = getSubjects().find(x => x.id === f.subject);
      chips.push({ label: 'Subject: ' + (s ? s.name : f.subject), href: url(base, { subject: null }) });
    }
    if (f.presenter) {
      const pr = getPresenters().find(x => x.id === f.presenter);
      chips.push({ label: 'Presenter: ' + (pr ? pr.name : f.presenter), href: url(base, { presenter: null }) });
    }
    for (const t of f.tags) chips.push({ label: '#' + tagName(t), href: url(base, { tags: f.tags.filter(x => x !== t) }) });
    if (f.q) chips.push({ label: `“${f.q}”`, href: url(base, { q: '' }) });
    return chips;
  }

  /** Video counts per book id and per "book:chapter" (a video counts once per book/chapter it touches). */
  function counts(videos) {
    const book = new Map(), chapter = new Map();
    for (const v of videos) {
      const bs = new Set(), cs = new Set();
      for (const r of v.scriptures || []) {
        const b = byId.get(r.book_id);
        if (!b) continue;
        bs.add(b.id);
        const last = r.chapter_end ?? r.chapter_start;
        for (let c = r.chapter_start; c <= last; c++) cs.add(`${b.id}:${c}`);
      }
      bs.forEach(k => book.set(k, (book.get(k) || 0) + 1));
      cs.forEach(k => chapter.set(k, (chapter.get(k) || 0) + 1));
    }
    return { book, chapter };
  }

  function tagCounts(videos) {
    const m = new Map();
    for (const v of videos) for (const t of new Set(v.tags || [])) m.set(t, (m.get(t) || 0) + 1);
    return m;
  }

  return { parseQuery, apply, url, activeChips, counts, tagCounts, subjectName, tagName, presenterOf, SORTS, PAGE_SIZE };
}

module.exports = { createFilter, PAGE_SIZE };
