'use strict';
/*
 * Subjects and tags: add, rename, delete/merge.
 * Pure functions: each takes the current arrays and returns new ones (nothing is changed in
 * place), so the server can validate, then save, tests need no files.
 * Problems throw a TaxonomyError whose message is shown to the admin.
 */
/** "Holy Spirit!" → "holy-spirit": the URL-safe id stored in videos and tags.json. */
const slugify = s => String(s || '').toLowerCase().trim()
  .replace(/^#/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** "holy-spirit" → "Holy Spirit": a display name for a tag typed in lower case. */
const titleCase = s => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

class TaxonomyError extends Error {}

const NAME_MAX = 40;
const NAME_PATTERN = "[A-Za-z0-9][A-Za-z0-9 '&,.\\-]*"; // also used as the form's pattern attribute
const NAME_RE = new RegExp(`^${NAME_PATTERN}$`);

/** Trim, collapse spaces, check length and characters. */
function cleanName(name, what) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (!n) throw new TaxonomyError(`${what} name is required.`);
  if (n.length > NAME_MAX) throw new TaxonomyError(`${what} name must be ${NAME_MAX} characters or fewer.`);
  if (!NAME_RE.test(n)) throw new TaxonomyError(`${what} name can use letters, numbers, spaces and ' & , . -`);
  return n;
}

const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

// ---------- subjects: [{ id, name }]; a video has one subject_id ----------

function addSubject(subjects, name) {
  const n = cleanName(name, 'Subject');
  if (subjects.some(s => same(s.name, n))) throw new TaxonomyError(`There is already a subject called “${n}”.`);
  const subject = { id: subjects.reduce((m, s) => Math.max(m, s.id), 0) + 1, name: n };
  return { subjects: [...subjects, subject], subject };
}

function renameSubject(subjects, id, name) {
  const n = cleanName(name, 'Subject');
  if (!subjects.some(s => s.id === id)) throw new TaxonomyError('That subject no longer exists.');
  if (subjects.some(s => s.id !== id && same(s.name, n))) throw new TaxonomyError(`There is already a subject called “${n}”.`);
  return { subjects: subjects.map(s => (s.id === id ? { ...s, name: n } : s)) };
}

/**
 * Delete a subject. If videos use it, `replacementId` is required.
 */
function deleteSubject(subjects, videos, id, replacementId) {
  if (!subjects.some(s => s.id === id)) throw new TaxonomyError('That subject no longer exists.');
  const used = videos.filter(v => v.subject_id === id).length;
  if (used) {
    if (!replacementId || replacementId === id || !subjects.some(s => s.id === replacementId)) {
      throw new TaxonomyError(`${used} video${used === 1 ? ' uses' : 's use'} this subject. Choose a subject to move ${used === 1 ? 'it' : 'them'} to.`);
    }
  }
  return {
    subjects: subjects.filter(s => s.id !== id),
    videos: videos.map(v => (v.subject_id === id ? { ...v, subject_id: replacementId } : v)),
    moved: used
  };
}

// ---------- tags: [{ slug, name }]; a video has many tags ----------

function addTag(tags, name) {
  const n = cleanName(name, 'Tag');
  const slug = slugify(n);
  if (tags.some(t => t.slug === slug)) throw new TaxonomyError(`There is already a tag “${n}”.`);
  const tag = { slug, name: n };
  return { tags: [...tags, tag], tag };
}

/** Rename changes the display name only; the slug used in links and on videos. */
function renameTag(tags, slug, name) {
  const n = cleanName(name, 'Tag');
  if (!tags.some(t => t.slug === slug)) throw new TaxonomyError('That tag no longer exists.');
  const clash = tags.find(t => t.slug !== slug && (t.slug === slugify(n) || same(t.name, n)));
  if (clash) throw new TaxonomyError(`There is already a tag “${clash.name}”. Delete this one and merge it into that tag instead.`);
  return { tags: tags.map(t => (t.slug === slug ? { ...t, name: n } : t)) };
}

/**
 * Delete a tag. It is removed from every video, or, with `replacementSlug`, replaced by that
 * tag, no video ends up with the same tag twice).
 */
function deleteTag(tags, videos, slug, replacementSlug) {
  if (!tags.some(t => t.slug === slug)) throw new TaxonomyError('That tag no longer exists.');
  if (replacementSlug && (replacementSlug === slug || !tags.some(t => t.slug === replacementSlug))) {
    throw new TaxonomyError('Choose a different, existing tag to merge into.');
  }
  let moved = 0;
  const out = videos.map(v => {
    if (!(v.tags || []).includes(slug)) return v;
    moved++;
    const next = v.tags.map(t => (t === slug ? replacementSlug : t)).filter(Boolean);
    return { ...v, tags: [...new Set(next)] };
  });
  return { tags: tags.filter(t => t.slug !== slug), videos: out, moved };
}

module.exports = {
  slugify, titleCase,
  TaxonomyError, NAME_MAX, NAME_PATTERN, cleanName,
  addSubject, renameSubject, deleteSubject, addTag, renameTag, deleteTag
};
