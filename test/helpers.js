'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createScripture } = require('../lib/scripture');

const ROOT = path.join(__dirname, '..');
const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'books.json'), 'utf8'));
const scripture = createScripture(books);

/** Build a v2 reference from text, e.g. ref('John 3:16-18'). */
const ref = text => {
  const r = scripture.parse(text);
  if (!r) throw new Error('bad test ref ' + text);
  return r[0];
};

const SUBJECTS = [{ id: 1, name: 'Faith' }, { id: 2, name: 'Prayer' }, { id: 3, name: 'Healing' }];
const TAGS = [{ slug: 'hope', name: 'Hope' }, { slug: 'prayer', name: 'Prayer' }, { slug: 'grace', name: 'Grace' }, { slug: 'comfort', name: 'Comfort' }];

let nextId = 1;
const video = (title, refs, extra = {}) => ({
  id: nextId++, title, description: '', facebook_url: 'https://www.facebook.com/watch/?v=' + nextId,
  facebook_video_id: String(nextId), presenter_id: null, subject_id: 1, tags: [],
  scriptures: refs.map(ref), featured: false, published_at: 1000 + nextId, updated_at: 1000 + nextId, ...extra
});

function sampleVideos() {
  nextId = 1;
  return [
    video('Born again', ['John 3:1-21'], { subject_id: 1, tags: ['hope', 'grace'], published_at: 5000 }),
    video('God so loved', ['John 3:16'], { subject_id: 1, tags: ['hope'], published_at: 9000 }),
    video('The Good Shepherd', ['John 10'], { subject_id: 2, tags: ['comfort'], published_at: 3000 }),
    video('Shepherd psalm', ['Psalm 23', 'John 10:11'], { subject_id: 2, tags: ['comfort', 'prayer'], published_at: 7000 }),
    video('Armor of God', ['Ephesians 6:10-18'], { subject_id: 3, tags: ['prayer'], published_at: 1000, description: 'Stand firm in the battle' }),
    video('Creation', ['Genesis 1-2'], { subject_id: 1, tags: [], published_at: 2000 }),
    video('Love chapter', ['1 Corinthians 13'], { subject_id: null, tags: ['grace'], published_at: 8000 })
  ];
}

/** Temp data folder with the given files (anything omitted is copied from ./data). */
function makeDataDir(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ministry-test-'));
  const defaults = {
    'videos.json': sampleVideos(), 'subjects.json': SUBJECTS, 'tags.json': TAGS,
    'votd.json': JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'votd.json'), 'utf8'))
  };
  for (const [name, value] of Object.entries({ ...defaults, ...files })) {
    if (value === undefined) continue;
    fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  }
  return dir;
}

/** A fake fetch for bible-api.com. mode: 'ok' | 'fail' | 'hang'. Records calls. */
function fakeFetch(mode = 'ok') {
  const f = async (url, opts = {}) => {
    f.calls.push(url);
    const m = f.mode;
    if (m === 'fail') return { ok: false, status: 503, json: async () => ({}) };
    if (m === 'hang') {
      return new Promise((_, reject) => opts.signal && opts.signal.addEventListener('abort', () => reject(opts.signal.reason)));
    }
    const ref = decodeURIComponent(url.split('bible-api.com/')[1].split('?')[0]);
    return {
      ok: true, status: 200,
      json: async () => ({ reference: ref, text: f.text || `Text of ${ref}.\n`, translation_name: 'King James Version' })
    };
  };
  f.calls = [];
  f.mode = mode;
  return f;
}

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

module.exports = { ROOT, books, scripture, ref, SUBJECTS, TAGS, sampleVideos, makeDataDir, fakeFetch, memoryStorage };
