'use strict';
/*
 * Verse of the day: server side = the schedule only.
 *  - Which verse: data/votd.json → "dates" override (YYYY-MM-DD, then MM-DD), else the next
 *    entry of "verses", one per calendar day in the site's time zone, cycling.
 *  - Related video: votd.json "video_id" for that date, or the newest video whose scripture
 *    covers the verse.
 * The verse TEXT is fetched by the visitor's browser from bible-api.com (public/js/votd.js),
 * so the server never calls the API and pages never wait on it.
 */

const DAY_MS = 86400000;

/** YYYY-MM-DD for `date` in `timeZone` (en-CA formats as YYYY-MM-DD). */
function localDate(timeZone, date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function createVotd({ store, scripture, getVideos = () => [], now = () => new Date(), configFile = 'votd.json' }) {
  const config = store.load(configFile);
  if (!Array.isArray(config.verses) || !config.verses.length) throw new Error(`${configFile}: "verses" must be a non-empty list`);
  const translation = config.translation || 'kjv';
  const timeZone = process.env.SITE_TIMEZONE || config.timezone || 'America/New_York';
  localDate(timeZone, new Date()); // throws early (RangeError) on a bad time zone name

  /** The scheduled entry for a YYYY-MM-DD date: { ref, message?, video_id? } */
  function entryFor(date) {
    const dates = config.dates || {};
    const override = dates[date] || dates[date.slice(5)];
    if (override && override.ref) return override;
    const [y, m, d] = date.split('-').map(Number);
    const dayNumber = Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
    return { ref: config.verses[dayNumber % config.verses.length] };
  }

  function relatedVideo(entry, refs) {
    const videos = getVideos();
    if (entry.video_id != null) return videos.find(v => v.id === entry.video_id) || null;
    const hits = videos.filter(v => (v.scriptures || []).some(r => refs.some(q => scripture.overlaps(r, q))));
    hits.sort((a, b) => (b.published_at || 0) - (a.published_at || 0));
    return hits[0] || null;
  }

  /** Today's verse: what to show and what the browser should fetch. */
  function get() {
    const date = localDate(timeZone, now());
    const entry = entryFor(date);
    const refs = scripture.parse(entry.ref) || [];
    return {
      date,
      ref: entry.ref,                                   // sent to bible-api.com as written
      refs,
      reference: refs.map(scripture.format).join('; ') || entry.ref,
      translation,
      translation_label: translation.toUpperCase(),
      translation_name: config.translation_name || translation.toUpperCase(),
      message: entry.message || '',
      video: relatedVideo(entry, refs)
    };
  }

  return { get, entryFor, timeZone };
}

module.exports = { createVotd, localDate };
