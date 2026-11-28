'use strict';
/*
 * Data format migration (v1 → v2). Pure functions; idempotent (running twice changes nothing).
 *
 * videos v1: flat book_id / chapter_start / verse_start / chapter_end / verse_end, plus
 *            subject_name (copied), ref_display / embed_html (never set)
 * videos v2: scriptures: [ref, ...], presenter_id, facebook_video_id, updated_at; no copied names
 * tags   v1: ["hope", ...]
 * tags   v2: [{ "slug": "hope", "name": "Hope" }, ...]
 */

const slugify = s => String(s || '').toLowerCase().trim()
  .replace(/^#/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const titleCase = s => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

/** Extract the numeric Facebook video id from common URL shapes, or null. */
function facebookVideoId(url) {
  const s = String(url || '');
  const m = s.match(/[?&]v=(\d+)/) || s.match(/\/videos\/(?:[^/?#]+\/)?(\d+)/) || s.match(/\/reel\/(\d+)/);
  return m ? m[1] : null;
}

const FLAT = ['book_id', 'chapter_start', 'verse_start', 'chapter_end', 'verse_end'];
const DROP = [...FLAT, 'subject_name', 'ref_display', 'embed_html'];

function needsMigration(videos, tags) {
  return videos.some(v => !Array.isArray(v.scriptures) || DROP.some(k => k in v))
    || tags.some(t => typeof t === 'string');
}

/**
 * @param {object[]} videos  @param {Array} tags  @param scripture  from createScripture()
 * @returns {{ videos, tags, changed: boolean }}
 */
function migrate(videos, tags, scripture) {
  const outTags = [];
  const seen = new Set();
  const addTag = (slug, name) => {
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    outTags.push({ slug, name: name || titleCase(slug) });
  };
  for (const t of tags) {
    if (typeof t === 'string') addTag(slugify(t), null);
    else if (t && t.slug) addTag(slugify(t.slug), t.name);
  }

  const outVideos = videos.map(v => {
    const out = {};
    let scriptures = Array.isArray(v.scriptures) ? v.scriptures : [];
    if (!scriptures.length && v.book_id) scriptures = [FLAT.reduce((r, k) => (r[k] = v[k] ?? null, r), {})];
    scriptures = scriptures.map(scripture.normalize);
    const vtags = [...new Set((v.tags || []).map(slugify).filter(Boolean))];
    vtags.forEach(t => addTag(t, null));
    Object.assign(out, {
      id: v.id,
      title: v.title || '',
      description: v.description || '',
      facebook_url: v.facebook_url || '',
      facebook_video_id: v.facebook_video_id ?? facebookVideoId(v.facebook_url),
      presenter_id: v.presenter_id ?? null,
      subject_id: v.subject_id ?? null,
      tags: vtags,
      scriptures,
      featured: !!v.featured,
      published_at: v.published_at || Date.now(),
      updated_at: v.updated_at || v.published_at || Date.now()
    });
    // keep any unknown future fields
    for (const k of Object.keys(v)) if (!(k in out) && !DROP.includes(k)) out[k] = v[k];
    return out;
  });

  const changed = JSON.stringify(outVideos) !== JSON.stringify(videos) || JSON.stringify(outTags) !== JSON.stringify(tags);
  return { videos: outVideos, tags: outTags, changed };
}

module.exports = { migrate, needsMigration, slugify, titleCase, facebookVideoId };
