#!/usr/bin/env node
// Converts data/videos.json and data/tags.json to the v2 format (see README "Video record format").
// Backs both files up first. Safe to run more than once. The server also does this automatically
// on startup when it finds old-format data.
// Usage: node scripts/migrate-data.js [dataDir]
'use strict';
const path = require('path');
const { createStore } = require('../lib/store');
const { createScripture } = require('../lib/scripture');
const { migrate, needsMigration } = require('../lib/migrate');

const dir = path.resolve(process.argv[2] || process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const store = createStore(dir);
const scripture = createScripture(createStore(path.join(__dirname, '..', 'data')).load('books.json'));
const videos = store.load('videos.json', []);
const tags = store.load('tags.json', []);

if (!needsMigration(videos, tags)) {
  console.log('Data is already in the v2 format. Nothing to do.');
  process.exit(0);
}
const r = migrate(videos, tags, scripture);
const bad = r.videos.flatMap(v => v.scriptures.map(s => [v, scripture.validate(s)])).filter(([, e]) => e);
for (const [v, e] of bad) console.warn(`  ! video ${v.id} "${v.title}": ${e}`);
const backups = [store.backup('videos.json'), store.backup('tags.json')].filter(Boolean);
store.save('videos.json', r.videos);
store.save('tags.json', r.tags);
console.log(`Migrated ${r.videos.length} videos and ${r.tags.length} tags in ${dir}`);
console.log('Backups:\n  ' + backups.join('\n  '));
