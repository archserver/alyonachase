/*
 * Bible passage text for the video pages, from the Free Use Bible API (bible.helloao.org).
 * That API does not need as key: it serves one whole chapter per request as JSON. This service
 * fetches the chapters a passage covers, keeping only the verses in range, and caches each
 * chapter in memory (Scripture text never changes).
 *
 * (The verse of the day uses a different API, bible-api.com: see public/js/votd.js.)
 */
'use strict';

const API_BASE = 'https://bible.helloao.org/api';
const MAX_CHAPTERS = 5;      // longer passages are cut here, with a "continue reading" note
const CACHE_LIMIT = 300;     // chapters kept in memory

// USFM book codes, in canonical order (index 0 = book 1, Genesis), as the API names books.
const BOOK_CODES = ('GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM ' +
  'EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI ' +
  '2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV').split(' ');

class PassageError extends Error {}

/**
 * One verse from the API's content list as plain text. Poetry lines and explicit line breaks
 * become "\n" (the page shows them with white-space: pre-line); footnote markers are dropped.
 */
function verseText(content) {
  const lines = [''];
  const add = (text, newLine) => {
    const t = String(text).trim();
    if (!t) return;
    if (newLine && lines[lines.length - 1]) lines.push('');
    const last = lines.length - 1;
    lines[last] = lines[last] ? `${lines[last]} ${t}` : t;
  };
  for (const part of content || []) {
    if (typeof part === 'string') add(part, false);
    else if (part && part.lineBreak) lines.push('');
    else if (part && typeof part.text === 'string') add(part.text, Boolean(part.poem));
  }
  return lines.filter(Boolean).join('\n').replace(/ +([,.;:!?’”])/g, '$1');
}

/**
 * Turn a chapter's content list into [{ verse, text, heading?, para? }]. Section headings
 * and paragraph breaks are attached to the verse that follows them.
 */
function parseChapter(content) {
  const verses = [];
  let heading = null, para = false;
  for (const item of content || []) {
    if (item.type === 'heading') heading = (item.content || []).join(' ').trim() || heading;
    else if (item.type === 'line_break') para = true;
    else if (item.type === 'verse') {
      const verse = { verse: item.number, text: verseText(item.content) };
      if (heading) verse.heading = heading;
      if (para) verse.para = true;
      verses.push(verse);
      heading = null; para = false;
    }
  }
  return verses;
}

/**
 * @param {object} deps
 * @param {object} deps.scripture  from lib/scripture.js (book lookup, format)
 * @param {string} [deps.translation]  API translation id, e.g. BSB, eng_kjv, ENGWEBP
 * @param {Function} [deps.fetchFn]
 * @param {number} [deps.timeoutMs]
 */
function createPassageService({ scripture, translation = 'BSB', fetchFn = globalThis.fetch, timeoutMs = 6000 }) {
  if (!/^[\w-]{2,40}$/.test(translation)) throw new Error('PASSAGE_TRANSLATION must be an API translation id like BSB or eng_kjv');
  const cache = new Map(); // "JHN/3" -> Promise<{ verses, translationName }>

  /** Fetch one chapter (cached). A failed fetch is removed from the cache so it's retried later. */
  function chapter(code, number) {
    const key = `${code}/${number}`;
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key); cache.set(key, hit); // most recently used goes last
      return hit;
    }
    const load = (async () => {
      let response;
      try {
        response = await fetchFn(`${API_BASE}/${translation}/${key}.json`, { signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new PassageError('The Bible text service could not be reached.');
      }
      if (!response.ok) throw new PassageError(`The Bible text service responded ${response.status}.`);
      const data = await response.json();
      const verses = parseChapter(data.chapter && data.chapter.content);
      if (!verses.length) throw new PassageError('The Bible text service returned no verses.');
      return { verses, translationName: (data.translation && (data.translation.englishName || data.translation.name)) || translation };
    })();
    cache.set(key, load);
    load.catch(() => cache.delete(key));
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return load;
  }

  /**
   * The text of one stored passage ({ book_id, chapter_start, verse_start, chapter_end, verse_end }).
   * Resolves to { label, translation, chapters: [{ chapter, verses }], truncated }.
   */
  async function getPassage(ref) {
    const book = scripture.byId.get(ref.book_id);
    if (!book || !ref.chapter_start) throw new PassageError('Unknown passage.');
    const code = BOOK_CODES[book.book_order - 1];
    const firstCh = ref.chapter_start;
    const lastCh = ref.chapter_end || firstCh;
    const firstV = ref.verse_start || 1;
    // no end verse: to the end of the last chapter (or just the one verse, for "John 3:16")
    const lastV = ref.verse_end || (ref.verse_start && !ref.chapter_end ? ref.verse_start : Infinity);
    const shownLastCh = Math.min(lastCh, firstCh + MAX_CHAPTERS - 1);

    const numbers = Array.from({ length: shownLastCh - firstCh + 1 }, (_, i) => firstCh + i);
    const loaded = await Promise.all(numbers.map(n => chapter(code, n)));
    const chapters = loaded.map(({ verses }, i) => {
      const n = numbers[i];
      const from = n === firstCh ? firstV : 1;
      const to = n === lastCh ? lastV : Infinity;
      return { chapter: n, verses: verses.filter(v => v.verse >= from && v.verse <= to) };
    }).filter(c => c.verses.length);
    if (!chapters.length) throw new PassageError('No verses found for that passage.');
    return { label: scripture.format(ref), translation: loaded[0].translationName, chapters, truncated: shownLastCh < lastCh };
  }

  return { getPassage, translation };
}

module.exports = { createPassageService, parseChapter, verseText, PassageError, BOOK_CODES, MAX_CHAPTERS };
