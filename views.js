'use strict';
const fs = require('fs');
const path = require('path');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON safe to drop inside <script> (no "</script>" or "<!--" breakouts)
const jsonScript = v => JSON.stringify(v).replace(/</g, '\\u003c');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const CSS = fs.readFileSync(path.join(__dirname, 'public', 'style.css'), 'utf8');

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>${CSS}</style><script type="module" src="/js/main.js"></script></head><body>
<header class="site-header"><a class="brand" href="/">✝ Video Ministry</a>
<nav><a href="/">Home</a> <a href="/videos">Videos</a> <a href="/books">Books</a> <a href="/tags">Tags</a></nav></header>
<main>${body}</main>
<footer class="site-footer">“Let everything that has breath praise the Lord.” — Psalm 150:6</footer>
</body></html>`;

/** Link to the /videos scripture filter for a reference (its starting verse or chapter). */
const refHref = r => `/videos?book=${r.book_id}&ch=${r.chapter_start}${r.verse_start ? `&vs=${r.verse_start}` : ''}`;

// The verse text is filled in by the browser (public/js/votd.js) from bible-api.com.
function votdCard(votd) {
  if (!votd) return '';
  const first = (votd.refs || [])[0];
  return `<section class="votd card" data-votd data-ref="${esc(votd.ref)}" data-translation="${esc(votd.translation)}" data-date="${esc(votd.date)}" data-state="loading">
<h2 class="votd-label">Verse of the Day</h2>
<blockquote><p class="votd-text" data-votd-text aria-live="polite">Loading today’s verse…</p></blockquote>
<noscript><p class="hint">Turn on JavaScript to see the verse text.</p></noscript>
<button class="linkbtn" type="button" data-votd-toggle aria-expanded="false" hidden>Show full verse ▾</button>
<p class="votd-ref">— ${esc(votd.reference)} <span class="votd-tr" data-votd-translation title="${esc(votd.translation_name)}" hidden>(${esc(votd.translation_label)})</span></p>
${votd.message ? `<p class="votd-msg">${esc(votd.message)}</p>` : ''}
${votd.video ? `<p class="votd-video">Related teaching: <a href="/videos/${votd.video.id}">${esc(votd.video.title)}</a></p>`
    : first ? `<p class="votd-video"><a href="${refHref(first)}">Teachings on this passage →</a></p>` : ''}
</section>`;
}

function videoCard(v) {
  return `<article class="video-card card" id="video-${v.id}">
<iframe src="https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(v.facebook_url)}&show_text=false" width="560" height="314" loading="lazy" style="border:none;overflow:hidden" scrolling="no" frameborder="0" allowfullscreen="true" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" title="${esc(v.title)}"></iframe>
<div class="video-card-body">
<h3><a href="/videos/${v.id}">${esc(v.title)}</a></h3>
${(v.refs || []).length ? `<p class="refs">${v.refs.map(r => `<a class="ref-chip" href="${refHref(r)}">${esc(r.label)}</a>`).join(' · ')}</p>` : ''}
${v.description ? `<p class="desc">${esc(v.description)}</p>` : ''}
${v.subject ? `<a class="chip subject" href="/videos?subject=${v.subject.id}">${esc(v.subject.name)}</a>` : ''}
${(v.tagObjs || []).map(t => `<a class="chip tag" href="/videos?tag=${encodeURIComponent(t.slug)}">#${esc(t.name)}</a>`).join(' ')}
</div></article>`;
}

// Cascading Book → Chapter → Verse selects. Server renders the options for the current
// values (works without JS); the script refills them when the book/chapter changes.
function cascadeScript(books, ids) {
  return `<script>
(function () {
  const BOOKS = ${jsonScript(books.map(b => ({ id: b.id, c: b.chapter_count, v: b.verses })))};
  const $ = id => document.getElementById(id);
  const fill = (sel, n, keep) => {
    const cur = keep ? sel.value : '';
    sel.innerHTML = '<option value="">' + (sel.dataset.blank || '') + '</option>' +
      Array.from({ length: n }, (_, i) => '<option>' + (i + 1) + '</option>').join('');
    sel.value = cur && +cur <= n ? cur : '';
    sel.disabled = n === 0;
  };
  const book = () => BOOKS.find(b => b.id === +$('${ids.book}').value);
  ${ids.pairs.map(([ch, vs]) => `
  $('${ch}').addEventListener('change', () => { const b = book(); const c = +$('${ch}').value; fill($('${vs}'), b && c ? b.v[c - 1] : 0); });`).join('')}
  $('${ids.book}').addEventListener('change', () => {
    const b = book();
    ${ids.pairs.map(([ch, vs]) => `fill($('${ch}'), b ? b.c : 0); fill($('${vs}'), 0);`).join(' ')}
  });${ids.endFallback ? `
  // With no end chapter chosen, the end verse is in the start chapter (e.g. 3:16–18).
  const [cs, ce, ve] = ${jsonScript(ids.endFallback)};
  const endFromStart = () => { if (!$(ce).value) { const b = book(); const c = +$(cs).value; fill($(ve), b && c ? b.v[c - 1] : 0, true); } };
  $(cs).addEventListener('change', endFromStart);
  $(ce).addEventListener('change', endFromStart);` : ''}
})();
</script>`;
}

const numOpts = (n, cur, blank = '') => `<option value="">${esc(blank)}</option>` +
  Array.from({ length: n }, (_, i) => `<option ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');

function filterForm({ books, subjects, tags, filters: f }) {
  const opt = (val, cur, label) => `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(label)}</option>`;
  const b = books.find(x => x.id === f.book);
  const bookOpts = ['OT', 'NT'].map(t => `<optgroup label="${t === 'OT' ? 'Old Testament' : 'New Testament'}">${books.filter(x => x.testament === t).map(x => opt(x.id, f.book, x.name)).join('')}</optgroup>`).join('');
  return `<form method="get" action="/videos" class="filters card" id="filters">
  <div class="filter-row">
    <label class="grow">Search <input type="search" name="q" value="${esc(f.q)}" placeholder="title, topic, or a verse like jn 3:16"></label>
    <label>Sort <select name="sort">
      ${opt('scripture', f.sort, 'By scripture')}${opt('newest', f.sort, 'Newest first')}${opt('oldest', f.sort, 'Oldest first')}${opt('subject', f.sort, 'Subject A–Z')}${opt('title', f.sort, 'Title A–Z')}
    </select></label>
  </div>
  <div class="filter-row">
    <label>Book <select name="book" id="q-book"><option value="">All books</option>${bookOpts}</select></label>
    <label>Chapter <select name="ch" id="q-ch" data-blank="All" ${b ? '' : 'disabled'}>${numOpts(b ? b.chapter_count : 0, f.ch, 'All')}</select></label>
    <label>Verse <select name="vs" id="q-vs" data-blank="All" ${b && f.ch ? '' : 'disabled'}>${numOpts(b && f.ch ? b.verses[f.ch - 1] : 0, f.vs, 'All')}</select></label>
    <label>Testament <select name="testament"><option value="">Both</option>${opt('OT', f.testament, 'Old')}${opt('NT', f.testament, 'New')}</select></label>
    <label>Subject <select name="subject"><option value="">All</option>${subjects.map(s => opt(s.id, f.subject, s.name)).join('')}</select></label>
  </div>
  ${tags.length ? `<fieldset class="tag-pick"><legend>Tags</legend>
    ${tags.map(t => `<label class="check"><input type="checkbox" name="tag" value="${esc(t.slug)}" ${f.tags.includes(t.slug) ? 'checked' : ''}> #${esc(t.name)}</label>`).join('')}
    <label class="match">Match <select name="match">${opt('all', f.match, 'all selected tags')}${opt('any', f.match, 'any selected tag')}</select></label>
  </fieldset>` : ''}
  <div class="filter-row"><button type="submit">Apply</button> <a class="linkbtn" href="/videos">Reset</a></div>
</form>
${cascadeScript(books, { book: 'q-book', pairs: [['q-ch', 'q-vs']] })}`;
}

function pager({ page: p, pages, url }) {
  if (pages <= 1) return '';
  const items = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - p) <= 2) items.push(i === p ? `<span class="current">${i}</span>` : `<a href="${esc(url({ page: i }))}">${i}</a>`);
    else if (items[items.length - 1] !== '…') items.push('…');
  }
  return `<nav class="pager" aria-label="Pages">
${p > 1 ? `<a href="${esc(url({ page: p - 1 }))}">‹ Prev</a>` : ''} ${items.join(' ')} ${p < pages ? `<a href="${esc(url({ page: p + 1 }))}">Next ›</a>` : ''}</nav>`;
}

// ---------- admin form (single passage; multi-passage editor is Week 6) ----------
function videoForm(books, subjects, tags, edit, error, draft) {
  const d = draft || edit || {};
  const r = (d.scriptures || [])[0] || {};
  const bookOpts = books.map(b => `<option value="${b.id}" ${r.book_id === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  const subjOpts = subjects.map(s => `<option value="${s.id}" ${d.subject_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  const tagName = slug => (tags.find(t => t.slug === slug) || { name: slug }).name;
  const b = books.find(x => x.id === r.book_id);
  const ce = r.chapter_end ?? null;
  return `${error ? `<p class="error">${esc(error)}</p>` : ''}
<form method="post" action="/admin/videos" class="card admin-form">
  ${edit ? `<input type="hidden" name="id" value="${edit.id}">` : ''}
  <label>Facebook video URL <input type="url" name="facebook_url" required placeholder="https://www.facebook.com/watch/?v=..." value="${esc(d.facebook_url)}"></label>
  <label>Title <input type="text" name="title" required value="${esc(d.title)}"></label>
  <label>Description <textarea name="description" rows="3">${esc(d.description)}</textarea></label>
  <label>Subject (one per video)
    <select name="subject" required><option value="">— choose subject —</option>${subjOpts}</select></label>
  <fieldset><legend>Scripture</legend>
    <label>Book <select name="book" id="f-book" required><option value="">— book —</option>${bookOpts}</select></label>
    <div class="ref-row">
      <span>From</span>
      <label>Ch <select name="chapter_start" id="f-cs" required>${numOpts(b ? b.chapter_count : 0, r.chapter_start)}</select></label>
      <label>Vs <select name="verse_start" id="f-vs">${numOpts(b && r.chapter_start ? b.verses[r.chapter_start - 1] : 0, r.verse_start)}</select></label>
      <span>to</span>
      <label>Ch <select name="chapter_end" id="f-ce">${numOpts(b ? b.chapter_count : 0, ce)}</select></label>
      <label>Vs <select name="verse_end" id="f-ve">${numOpts(b && (ce || r.chapter_start) ? b.verses[(ce || r.chapter_start) - 1] : 0, r.verse_end)}</select></label>
    </div>
    <p class="hint">Leave “to” blank for a single verse or whole chapter. An end chapter without an end verse runs to the end of that chapter.</p>
  </fieldset>
  <label>Tags (comma-separated) <input type="text" name="tags" list="taglist" placeholder="faith, healing, prayer" value="${esc((d.tags || []).map(tagName).join(', '))}">
  <datalist id="taglist">${tags.map(t => `<option value="${esc(t.name)}">`).join('')}</datalist></label>
  <label class="check"><input type="checkbox" name="featured" ${d.featured ? 'checked' : ''}> Feature on homepage</label>
  <button type="submit">${edit ? 'Save changes' : 'Add video'}</button>
  ${edit ? `<a class="linkbtn" href="/admin">Cancel</a>` : ''}
</form>
${cascadeScript(books, { book: 'f-book', pairs: [['f-cs', 'f-vs'], ['f-ce', 'f-ve']], endFallback: ['f-cs', 'f-ce', 'f-ve'] })}`;
}

// ---------- pages ----------
const views = {
  home({ votd, featured, subjects, total }) {
    return page('Home', `
${votdCard(votd)}
<section class="hero"><h1>Welcome</h1>
<p>${plural(total, 'video teaching')} — browse <a href="/videos">all videos</a>, or by <a href="/books">book of the Bible</a> or <a href="/tags">tag</a>.</p></section>
${featured ? `<section><h2>Featured</h2>${videoCard(featured)}</section>` : ''}
<section class="card"><h2>Subjects</h2><div>${subjects.map(s => `<a class="chip subject" href="/videos?subject=${s.id}">${esc(s.name)}</a>`).join(' ')}</div></section>`);
  },

  videoList(ctx) {
    const { list, total, page: p, pages, chips, url, votd, searchLabel } = ctx;
    return page('Videos', `
${votdCard(votd)}
${filterForm(ctx)}
${chips.length ? `<div class="active-filters">${chips.map(c => `<a class="chip active" href="${esc(c.href)}" title="Remove filter">${esc(c.label)} ✕</a>`).join(' ')} <a class="linkbtn" href="/videos">Clear all</a></div>` : ''}
${searchLabel ? `<p class="hint">Including videos covering <strong>${esc(searchLabel)}</strong>.</p>` : ''}
<h2>${plural(total, 'video')}${pages > 1 ? ` <span class="hint">· page ${p} of ${pages}</span>` : ''}</h2>
<div class="grid">${list.map(videoCard).join('') || `<p>No videos match.${chips.length ? ' <a href="/videos">Clear filters</a>.' : ''}</p>`}</div>
${pager({ page: p, pages, url })}`);
  },

  videoDetail({ video }) {
    return page(video.title, `<p><a href="/videos">← All videos</a></p>${videoCard(video)}`);
  },

  bookIndex({ books, counts }) {
    const col = t => `<section class="card"><h2>${t === 'OT' ? 'Old Testament' : 'New Testament'}</h2><ul class="book-list">
${books.filter(b => b.testament === t).map(b => {
    const n = counts.get(b.id) || 0;
    return `<li class="${n ? '' : 'empty'}"><a href="/books/${b.id}">${esc(b.name)}</a> <span class="count">${n || ''}</span></li>`;
  }).join('')}</ul></section>`;
    return page('Books', `<h1>Browse by book</h1><p class="hint">Numbers show how many videos teach from each book.</p>
<div class="two-col">${col('OT')}${col('NT')}</div>`);
  },

  bookDetail({ book, total, chapterCounts }) {
    const cells = Array.from({ length: book.chapter_count }, (_, i) => {
      const n = chapterCounts.get(`${book.id}:${i + 1}`) || 0;
      return `<a class="ch-cell ${n ? 'has' : ''}" href="/videos?book=${book.id}&ch=${i + 1}" title="${plural(n, 'video')}">${i + 1}${n ? `<small>${n}</small>` : ''}</a>`;
    }).join('');
    return page(book.name, `<p><a href="/books">← All books</a></p>
<h1>${esc(book.name)}</h1>
<p>${plural(total, 'video')} · ${plural(book.chapter_count, 'chapter')} · <a href="/videos?book=${book.id}">See all ${esc(book.name)} videos</a></p>
<div class="ch-grid">${cells}</div>`);
  },

  tagIndex({ tags, counts }) {
    const sorted = [...tags].sort((a, b) => (counts.get(b.slug) || 0) - (counts.get(a.slug) || 0) || a.name.localeCompare(b.name));
    return page('Tags', `<h1>Browse by tag</h1><section class="card"><div class="tag-cloud">
${sorted.map(t => `<a class="chip tag" href="/videos?tag=${encodeURIComponent(t.slug)}">#${esc(t.name)} <span class="count">${counts.get(t.slug) || 0}</span></a>`).join(' ') || '<p>No tags yet.</p>'}
</div></section>`);
  },

  login({ error, lock }) {
    return page('Admin login', `
<section class="card login-card">
<h1>Admin</h1>
${lock > 0 ? `<p class="error">Too many attempts. Locked for ${plural(lock, 'more minute')}.</p>` : `
${error ? `<p class="error">${esc(error)}</p>` : ''}
<form method="post" action="/login"><label>Passphrase <input type="password" name="password" required autofocus></label>
<button type="submit">Sign in</button></form>`}
</section>`);
  },

  admin({ videos, subjects, tags, books, edit, error, draft }) {
    const rows = videos.map(v => `<tr>
<td>${esc(v.title)}</td><td>${v.refs.map(r => esc(r.label)).join('; ')}</td><td>${esc(v.subject ? v.subject.name : '')}</td>
<td>${v.tagObjs.map(t => `#${esc(t.name)}`).join(' ')}</td>
<td>${v.featured ? '★' : ''}</td>
<td class="actions">
<a href="/admin/videos/${v.id}/edit">Edit</a>
<form method="post" action="/admin/videos/${v.id}/feature" class="inline"><button class="linkbtn" type="submit">${v.featured ? 'Unfeature' : 'Feature'}</button></form>
<form method="post" action="/admin/videos/${v.id}/delete" class="inline" onsubmit="return confirm('Delete this video?')"><button class="linkbtn danger" type="submit">Delete</button></form>
</td></tr>`).join('');
    return page('Admin', `
<h1>Manage videos</h1>
${videoForm(books, subjects, tags, edit, error, draft)}
<h2>All videos (${videos.length})</h2>
<table class="admin-table"><tr><th>Title</th><th>Scripture</th><th>Subject</th><th>Tags</th><th>★</th><th></th></tr>${rows}</table>
<form method="post" action="/logout"><button class="linkbtn" type="submit">Log out</button></form>`);
  },

  notFound(msg) {
    return page('Not found', `<h1>${msg ? 'Sorry' : 'Page not found'}</h1><p>${esc(msg || 'That page does not exist.')}</p><p><a href="/">Go home</a></p>`);
  }
};

module.exports = views;
module.exports.esc = esc;
