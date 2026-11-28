#!/usr/bin/env node
// One-time (re-runnable) script: adds `testament` and `aliases` to data/books.json.
// Usage: node scripts/add-book-metadata.js
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'books.json');

// Common abbreviations (SBL / OSIS / everyday). Matching is case-insensitive and
// ignores dots and spaces, so "1 Cor", "1cor" and "1 Cor." are all the same alias.
const ALIASES = {
  1: ['Gen', 'Ge', 'Gn'], 2: ['Exod', 'Exo', 'Ex'], 3: ['Lev', 'Le', 'Lv'], 4: ['Num', 'Nu', 'Nm', 'Nb'],
  5: ['Deut', 'Deu', 'Dt'], 6: ['Josh', 'Jos', 'Jsh'], 7: ['Judg', 'Jdg', 'Jg', 'Jdgs'], 8: ['Ruth', 'Rth', 'Ru'],
  9: ['1Sam', '1Sa', '1Sm', '1 Samuel'], 10: ['2Sam', '2Sa', '2Sm'], 11: ['1Kgs', '1Ki', '1Kin', '1Kg'],
  12: ['2Kgs', '2Ki', '2Kin', '2Kg'], 13: ['1Chr', '1Ch', '1Chron'], 14: ['2Chr', '2Ch', '2Chron'],
  15: ['Ezra', 'Ezr'], 16: ['Neh', 'Ne'], 17: ['Esth', 'Est', 'Es'], 18: ['Job', 'Jb'],
  19: ['Ps', 'Psa', 'Psm', 'Pss', 'Psalms'], 20: ['Prov', 'Pro', 'Prv', 'Pr'], 21: ['Eccl', 'Ecc', 'Ec', 'Qoh', 'Eccles'],
  22: ['Song', 'SOS', 'So', 'Song of Songs', 'Songs', 'Canticles', 'Cant'], 23: ['Isa', 'Is'], 24: ['Jer', 'Je', 'Jr'],
  25: ['Lam', 'La'], 26: ['Ezek', 'Eze', 'Ezk'], 27: ['Dan', 'Da', 'Dn'], 28: ['Hos', 'Ho'], 29: ['Joel', 'Jl'],
  30: ['Amos', 'Am'], 31: ['Obad', 'Ob', 'Oba'], 32: ['Jonah', 'Jon', 'Jnh'], 33: ['Mic', 'Mc'], 34: ['Nah', 'Na'],
  35: ['Hab', 'Hb'], 36: ['Zeph', 'Zep', 'Zp'], 37: ['Hag', 'Hg'], 38: ['Zech', 'Zec', 'Zc'], 39: ['Mal', 'Ml'],
  40: ['Matt', 'Mat', 'Mt'], 41: ['Mark', 'Mrk', 'Mar', 'Mk', 'Mr'], 42: ['Luke', 'Luk', 'Lk'], 43: ['John', 'Jhn', 'Jn', 'Joh'],
  44: ['Acts', 'Act', 'Ac'], 45: ['Rom', 'Ro', 'Rm'], 46: ['1Cor', '1Co'], 47: ['2Cor', '2Co'], 48: ['Gal', 'Ga'],
  49: ['Eph', 'Ephes'], 50: ['Phil', 'Php', 'Pp'], 51: ['Col', 'Co'], 52: ['1Thess', '1Th', '1Thes'],
  53: ['2Thess', '2Th', '2Thes'], 54: ['1Tim', '1Ti'], 55: ['2Tim', '2Ti'], 56: ['Titus', 'Tit', 'Ti'],
  57: ['Phlm', 'Philem', 'Phm', 'Pm'], 58: ['Heb'], 59: ['Jas', 'Jm', 'Jam'], 60: ['1Pet', '1Pe', '1Pt', '1P'],
  61: ['2Pet', '2Pe', '2Pt', '2P'], 62: ['1John', '1Jn', '1Jhn', '1Jo'], 63: ['2John', '2Jn', '2Jhn', '2Jo'],
  64: ['3John', '3Jn', '3Jhn', '3Jo'], 65: ['Jude', 'Jud', 'Jd'], 66: ['Rev', 'Re', 'Rv', 'Revelations', 'Apocalypse']
};

const books = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const out = books.map(b => ({
  id: b.id,
  name: b.name,
  abbrev: b.abbrev,
  book_order: b.book_order,
  testament: b.book_order <= 39 ? 'OT' : 'NT',
  aliases: ALIASES[b.id] || [],
  chapter_count: b.chapter_count,
  verses: b.verses
}));
// Compact layout: one book per line keeps the file readable (~70 lines instead of 1,800).
fs.writeFileSync(FILE, '[\n' + out.map(b => ' ' + JSON.stringify(b)).join(',\n') + '\n]\n');
console.log(`Updated ${out.length} books in ${FILE}`);
