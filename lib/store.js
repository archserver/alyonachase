'use strict';
/*
 * JSON file store.
 *  - load(): a missing file returns the fallback; a file that exists but won't parse THROWS,
 *    so the site refuses to start instead of silently treating it as empty (and later
 *    overwriting real content with nothing).
 *  - save(): writes to a temp file in the same folder, then renames it over the original,
 *    so a crash mid-write can never leave a half-written file.
 */
const fs = require('fs');
const path = require('path');

function createStore(dir) {
  const file = name => path.join(dir, name);

  function load(name, fallback) {
    let text;
    try { text = fs.readFileSync(file(name), 'utf8'); }
    catch (e) {
      if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
      throw e;
    }
    try { return JSON.parse(text); }
    catch (e) { throw new Error(`${file(name)} is not valid JSON (${e.message}). Fix or restore it from a backup.`); }
  }

  function save(name, value) {
    const target = file(name);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
    fs.renameSync(tmp, target);
  }

  /** Copy a file to <name>.backup-<timestamp>.json; returns the backup path (or null if absent). */
  function backup(name) {
    const src = file(name);
    if (!fs.existsSync(src)) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = file(name.replace(/\.json$/, '') + `.backup-${stamp}.json`);
    fs.copyFileSync(src, dest);
    return dest;
  }

  return { dir, load, save, backup, file };
}

module.exports = { createStore };
