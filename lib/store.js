'use strict';
/*
 * JSON file store.
 *  - load(): a missing file returns the fallback; a file that exists but won't parse THROWS,
 *    so the site refuses to start instead of silently treating it as empty (and later
 *    overwriting real content with nothing).
 *  - save(): writes to a temp file in the same folder, then renames it over the original,
 *    so a crash mid-write cannot leave a half-written file.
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

  const backupDir = path.join(dir, 'backups');
  let lastStamp = '';
  let sameStampCount = 0;

  /**
   * Copy a file to backups/<name>.backup-<timestamp>.json, keeping only the newest `keep`
   * backups of that file. Returns the backup path, or null if the file doesn't exist.
   */
  function backup(name, { keep = 20 } = {}) {
    const src = file(name);
    if (!fs.existsSync(src)) return null;
    fs.mkdirSync(backupDir, { recursive: true });
    const time = new Date().toISOString().replace(/[:.]/g, '-');
    // A counter keeps two saves in the same millisecond distinct and in order.
    sameStampCount = time === lastStamp ? sameStampCount + 1 : 0;
    lastStamp = time;
    const stamp = `${time}-${String(sameStampCount).padStart(3, '0')}`;
    const prefix = name.replace(/\.json$/, '') + '.backup-';
    const dest = path.join(backupDir, `${prefix}${stamp}.json`);
    fs.copyFileSync(src, dest);
    // ISO timestamps sort as text, so the oldest come first.
    const old = fs.readdirSync(backupDir).filter(f => f.startsWith(prefix)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.unlinkSync(path.join(backupDir, f));
    return dest;
  }

  return { dir, load, save, backup, file };
}

module.exports = { createStore };
