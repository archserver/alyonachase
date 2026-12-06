'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeDataDir } = require('./helpers');
const { createStore } = require('../lib/store');

test('missing file returns the fallback', () => {
  const s = createStore(makeDataDir());
  assert.deepEqual(s.load('nope.json', []), []);
  assert.throws(() => s.load('nope.json'), /ENOENT/);
});

test('corrupt file throws instead of silently returning empty', () => {
  const dir = makeDataDir({ 'videos.json': '[{"id": 1,' });
  assert.throws(() => createStore(dir).load('videos.json', []), /not valid JSON/);
});

test('save writes atomically and leaves no temp files', () => {
  const dir = makeDataDir();
  const s = createStore(dir);
  s.save('videos.json', [{ id: 42 }]);
  assert.deepEqual(s.load('videos.json'), [{ id: 42 }]);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
});

test('backup copies the file with a timestamp', () => {
  const dir = makeDataDir();
  const s = createStore(dir);
  const b = s.backup('videos.json');
  assert.match(path.basename(b), /^videos\.backup-.*\.json$/);
  assert.equal(fs.readFileSync(b, 'utf8'), fs.readFileSync(path.join(dir, 'videos.json'), 'utf8'));
  assert.equal(s.backup('nope.json'), null);
  assert.equal(path.basename(path.dirname(b)), 'backups', 'backups go in their own folder');
});

test('backup keeps only the newest N copies of each file', () => {
  const dir = makeDataDir();
  const s = createStore(dir);
  const made = [];
  for (let i = 0; i < 6; i++) made.push(path.basename(s.backup('videos.json', { keep: 3 })));
  s.backup('tags.json', { keep: 3 });
  const left = fs.readdirSync(path.join(dir, 'backups'));
  assert.deepEqual(left.filter(f => f.startsWith('videos')).sort(), made.slice(3).sort());
  assert.equal(left.filter(f => f.startsWith('tags')).length, 1, 'other files untouched');
});
