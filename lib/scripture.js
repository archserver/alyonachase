'use strict';
/*
 * Scripture references: validation, normalization, display, ranges, overlap, parsing.
 *
 * A reference (stored in videos.json `scriptures[]`):
 *   { book_id, chapter_start, verse_start, chapter_end, verse_end }
 *   - chapter_start is required; verse_start null = whole chapter
 *   - chapter_end / verse_end both null = single verse or single chapter
 *   - ranges stay within one book
 *
 * Positions are compared as numbers: chapter * 1000 + verse (no chapter has >= 1000 verses).
 */

const POS = (ch, vs) => ch * 1000 + vs;

function createScripture(books) {
  const byId = new Map(books.map(b => [b.id, b]));
  const lastVerse = (b, ch) => b.verses[ch - 1];
  const isInt = n => Number.isInteger(n);

  // ---------- book name lookup ----------
  const ORDINALS = [[/^(iii|third|3rd)\s*/, '3'], [/^(ii|second|2nd)\s*/, '2'], [/^(i|first|1st)\s+/, '1']];
  function normName(s) {
    let t = String(s).toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
    for (const [re, d] of ORDINALS) if (re.test(t)) { t = t.replace(re, d); break; }
    return t.replace(/\s+/g, '');
  }
  const nameIndex = new Map();
  for (const b of books) {
    for (const n of [b.name, b.abbrev, ...(b.aliases || [])]) {
      const k = normName(n);
      if (nameIndex.has(k) && nameIndex.get(k) !== b) throw new Error(`Book alias "${n}" is ambiguous`);
      nameIndex.set(k, b);
    }
  }
  function findBook(text) {
    const k = normName(text);
    if (!k) return null;
    if (nameIndex.has(k)) return nameIndex.get(k);
    if (k.length < 3) return null;
    const hits = books.filter(b => normName(b.name).startsWith(k));
    return hits.length === 1 ? hits[0] : null;
  }

  // ---------- normalize & validate ----------
  const num = v => (v === '' || v == null ? null : +v);

  /** Return a canonical copy of a reference (does not validate bounds). */
  function normalize(r) {
    const book_id = num(r.book_id);
    const cs = num(r.chapter_start);
    let vs = num(r.verse_start), ce = num(r.chapter_end), ve = num(r.verse_end);
    const b = byId.get(book_id);
    if (ce != null && ce === cs) ce = null;                // same chapter → single-chapter form
    if (ve != null && ce == null && vs == null) vs = 1;    // "John 3 – v.10" → 3:1–10
    if (vs == null && ce != null && ve != null) vs = 1;    // "John 3 – 5:10" → 3:1–5:10
    if (vs != null && ce != null && ve == null && b && isInt(ce) && ce >= 1 && ce <= b.chapter_count)
      ve = lastVerse(b, ce);                               // "3:16 – ch 4" → 3:16–4:<last>
    if (ce == null && ve != null && ve === vs) ve = null;  // 3:16–16 → 3:16
    if (ce == null && vs == null) ve = null;
    return { book_id, chapter_start: cs, verse_start: vs, chapter_end: ce, verse_end: ve };
  }

  /** Returns an error string, or null when the (normalized) reference is valid. */
  function validate(r) {
    const b = byId.get(r.book_id);
    if (!b) return 'Select a Bible book';
    const okCh = c => isInt(c) && c >= 1 && c <= b.chapter_count;
    const okVs = (c, v) => isInt(v) && v >= 1 && v <= lastVerse(b, c);
    if (!okCh(r.chapter_start)) return `${b.name} has chapters 1–${b.chapter_count}`;
    if (r.verse_start != null && !okVs(r.chapter_start, r.verse_start))
      return `${b.name} ${r.chapter_start} has verses 1–${lastVerse(b, r.chapter_start)}`;
    const ec = r.chapter_end ?? r.chapter_start;
    if (r.chapter_end != null && !okCh(r.chapter_end)) return `${b.name} has chapters 1–${b.chapter_count}`;
    if (r.verse_end != null && !okVs(ec, r.verse_end)) return `${b.name} ${ec} has verses 1–${lastVerse(b, ec)}`;
    const [s, e] = range(r);
    if (e < s) return 'End reference is before the start reference';
    return null;
  }

  /** [startPos, endPos] inclusive. Whole chapters run verse 1 → last verse. */
  function range(r) {
    const b = byId.get(r.book_id);
    const cs = r.chapter_start;
    const ce = r.chapter_end ?? cs;
    const start = POS(cs, r.verse_start ?? 1);
    let endVs;
    if (r.verse_end != null) endVs = r.verse_end;
    else if (r.chapter_end == null && r.verse_start != null) endVs = r.verse_start;
    else endVs = b ? lastVerse(b, ce) : 999;
    return [start, POS(ce, endVs)];
  }

  function format(r) {
    const b = byId.get(r.book_id);
    if (!b || !r.chapter_start) return '';
    const { chapter_start: cs, verse_start: vs, chapter_end: ce, verse_end: ve } = r;
    if (vs == null) return ce == null ? `${b.name} ${cs}` : `${b.name} ${cs}–${ce}`;
    if (ce == null) return ve == null ? `${b.name} ${cs}:${vs}` : `${b.name} ${cs}:${vs}–${ve}`;
    return `${b.name} ${cs}:${vs}–${ce}:${ve}`;
  }

  /** Canonical sort key: book order, then position. */
  function sortKey(r) {
    const b = r && byId.get(r.book_id);
    if (!b) return Number.MAX_SAFE_INTEGER;
    return b.book_order * 1e6 + range(r)[0];
  }

  /**
   * Does reference `r` overlap the query {book_id, chapter?, verse?, chapter_end?, verse_end?}?
   * book only → any passage in the book; + chapter → touches that chapter; + verse → covers it.
   */
  function overlaps(r, q) {
    if (!q || r.book_id !== q.book_id) return false;
    if (q.chapter_start == null) return true;
    const [qs, qe] = range(q);
    const [s, e] = range(r);
    return s <= qe && qs <= e;
  }

  // ---------- parse typed references ("jn 3:16-18; Ps 46") ----------
  const REF_RE = /^(.+?)\s*(\d+)(?:\s*:\s*(\d+))?(?:\s*[-–—]\s*(\d+)(?:\s*:\s*(\d+))?)?$/;
  function parseOne(text) {
    const m = String(text).trim().match(REF_RE);
    if (!m) return null;
    const book = findBook(m[1]);
    if (!book) return null;
    let cs = +m[2];
    let vs = m[3] != null ? +m[3] : null;
    let ce = null, ve = null;
    if (book.chapter_count === 1 && vs == null && m[5] == null) {
      // One-chapter books are cited by verse: "Jude 24", "Philemon 4-7"
      vs = cs; cs = 1;
      if (m[4] != null) ve = +m[4];
    } else if (m[4] != null) {
      if (m[5] != null) { ce = +m[4]; ve = +m[5]; }   // 3:16-4:2  or  3-4:2
      else if (vs != null) ve = +m[4];                // 3:16-18
      else ce = +m[4];                                // 3-5
    }
    const ref = normalize({ book_id: book.id, chapter_start: cs, verse_start: vs, chapter_end: ce, verse_end: ve });
    return validate(ref) ? null : ref;
  }
  /** Parse "John 3:16; Ps 46:1-3". Returns an array of refs, or null if any part fails. */
  function parse(text) {
    const parts = String(text || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return null;
    const refs = parts.map(parseOne);
    return refs.every(Boolean) ? refs : null;
  }
  /** Parse a bare book name ("Romans", "1 cor") → book or null. */
  function parseBook(text) {
    return /\d\s*:/.test(text) ? null : findBook(text);
  }

  return { books, byId, normalize, validate, range, format, sortKey, overlaps, parse, parseOne, parseBook, findBook };
}

module.exports = { createScripture };
