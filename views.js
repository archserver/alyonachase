'use strict';
/*
 * Server-rendered HTML for every page. Each view returns a full page string.
 * Every value from data or the request goes through esc() before it reaches the HTML.
 * Browser behaviour lives in public/js (main.js on every page, admin.js on admin pages);
 * no inline event handlers.
 */
const fs = require('fs');
const path = require('path');
const { URL_PATTERN } = require('./lib/facebook-url');
const { NAME_MAX, NAME_PATTERN } = require('./lib/taxonomy');
const { LIMITS } = require('./lib/presenters');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON safe to drop inside <script> (no "</script>" or "<!--" breakouts)
const jsonScript = v => JSON.stringify(v).replace(/</g, '\\u003c');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const CSS = fs.readFileSync(path.join(__dirname, 'public', 'style.css'), 'utf8');

const page = (title, body, { scripts = [] } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>${CSS}</style><script type="module" src="/js/main.js"></script>${scripts.map(s => `<script type="module" src="${s}"></script>`).join('')}</head><body>
<header class="site-header"><a class="brand" href="/">✝ Video Ministry</a>
<nav><a href="/">Home</a> <a href="/videos">Videos</a> <a href="/books">Books</a> <a href="/tags">Tags</a> <a href="/about">About</a></nav></header>
<main>${body}</main>
<footer class="site-footer">“Let everything that has breath praise the Lord.” — Psalm 150:6</footer>
</body></html>`;

/** Link to the /videos scripture filter for a reference (its starting verse or chapter). */
const refHref = r => `/videos?book=${r.book_id}&ch=${r.chapter_start}${r.verse_start ? `&vs=${r.verse_start}` : ''}`;
const fmtDate = ms => (ms ? new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const csrfField = token => `<input type="hidden" name="_csrf" value="${esc(token)}">`;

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

/**
 * Facebook's embedded player, sized by CSS (16:9, or 9:16 for Reels), plus a
 * "Watch on Facebook" link that always works, even when the video can't be embedded
 * (it isn't Public, or the visitor's browser blocks Facebook).
 */
function player(v) {
  // Facebook lays the video out at the width/height in the URL, so Reels need an explicit
  // 9:16 height. public/js/main.js re-fits these numbers to the box's real size on load.
  const size = v.vertical ? 'width=360&height=640' : 'width=560&height=315';
  return `<div class="player${v.vertical ? ' vertical' : ''}">
<iframe src="https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(v.facebook_url)}&show_text=false&${size}" data-fb-player loading="lazy" scrolling="no" allowfullscreen="true" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" title="${esc(v.title)}"></iframe>
</div>
<p class="watch-fb"><a class="fb-btn" href="${esc(v.facebook_url)}" target="_blank" rel="noopener">Watch on Facebook ↗</a></p>`;
}

/**
 * The scrolling Bible-passage panel next to (Reels, wide screens) or under the player.
 * public/js/passage.js fills it from /api/videos/:id/passages; the <template> is one verse.
 */
function passagePanel(v) {
  return `<section class="passage-panel" data-passage-panel data-src="/api/videos/${v.id}/passages" aria-label="Bible passage">
<div class="passage-tabs" role="tablist" aria-label="Passages" hidden></div>
<div class="passage-scroll" tabindex="0" data-state="loading" aria-live="polite"><p class="hint">Loading ${esc(v.refs.map(r => r.label).join('; '))}…</p></div>
<p class="passage-credit" hidden></p>
<template id="verse-template"><p class="verse"><sup class="vnum"></sup> <span class="vtext"></span></p></template>
</section>`;
}

/**
 * A video in a list. It shows a preview tile instead of the Facebook player: clicks on an
 * embedded player go to Facebook, so the card couldn't open the video page. The title link
 * is stretched over the whole card (CSS ::after), so a click anywhere opens /videos/:id,
 * where the video plays next to its passage. Passage, subject and tag links sit above it.
 */
function videoCard(v) {
  const firstRef = (v.refs || [])[0];
  return `<article class="video-card card" id="video-${v.id}" data-video-id="${v.id}">
<div class="poster${v.vertical ? ' reel' : ''}" aria-hidden="true">
<span class="play">▶</span>
${v.vertical ? '<span class="poster-kind">Reel</span>' : ''}
${firstRef ? `<span class="poster-ref">${esc(firstRef.label)}${v.refs.length > 1 ? ` +${v.refs.length - 1}` : ''}</span>` : ''}
</div>
<div class="video-card-body">
<h3><a class="card-link" href="/videos/${v.id}">${esc(v.title)}</a></h3>
${(v.refs || []).length ? `<p class="refs">${v.refs.map(r => `<a class="ref-chip" href="${refHref(r)}">${esc(r.label)}</a>`).join(' · ')}</p>` : ''}
${v.presenter ? `<p class="presenter-line">${esc(v.presenter.name)}</p>` : ''}
${v.description ? `<p class="desc">${esc(v.description)}</p>` : ''}
${v.subject ? `<a class="chip subject" href="/videos?subject=${v.subject.id}">${esc(v.subject.name)}</a>` : ''}
${(v.tagObjs || []).map(t => `<a class="chip tag" href="/videos?tag=${encodeURIComponent(t.slug)}">#${esc(t.name)}</a>`).join(' ')}
</div></article>`;
}

// Cascading Book → Chapter → Verse selects for the public filter form. Server renders the
// options for the current values (works without JS); the script refills them on change.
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
  });
})();
</script>`;
}

const numOpts = (n, cur, blank = '') => `<option value="">${esc(blank)}</option>` +
  Array.from({ length: n }, (_, i) => `<option ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');
const opt = (val, cur, label) => `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(label)}</option>`;

function filterForm({ books, subjects, tags, presenters = [], filters: f }) {
  const b = books.find(x => x.id === f.book);
  const bookOpts = ['OT', 'NT'].map(t => `<optgroup label="${t === 'OT' ? 'Old Testament' : 'New Testament'}">${books.filter(x => x.testament === t).map(x => opt(x.id, f.book, x.name)).join('')}</optgroup>`).join('');
  return `<form method="get" action="/videos" class="filters card" id="filters">
  <div class="filter-row">
    <label class="grow">Search <input type="search" name="q" value="${esc(f.q)}" maxlength="200" placeholder="title, topic, or a verse like jn 3:16"></label>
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
    ${presenters.length > 1 ? `<label>Presenter <select name="presenter"><option value="">All</option>${presenters.map(p => opt(p.id, f.presenter, p.name)).join('')}</select></label>` : ''}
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

// ---------- admin building blocks ----------

/** Admin page shell: admin nav, logout, and the admin.js module. */
function adminPage(title, ctx, body) {
  const link = (href, label) => `<a href="${href}" ${ctx.path === href || (href !== '/admin' && ctx.path.startsWith(href)) ? 'aria-current="page"' : ''}>${label}</a>`;
  return page(title, `
<nav class="admin-nav card">
  ${link('/admin', 'Videos')} ${link('/admin/subjects', 'Subjects')} ${link('/admin/tags', 'Tags')}
  ${ctx.presenterId != null ? link(`/admin/presenters/${ctx.presenterId}`, 'Presenter') : ''}
  <form method="post" action="/logout" class="inline logout">${csrfField(ctx.csrf)}<button class="linkbtn" type="submit" title="Ends the admin session on every device">Log out</button></form>
</nav>
${body}`, { scripts: ['/js/admin.js'] });
}

/** One scripture passage row. `i` is the form index ("__i__" in the <template>). */
function passageRow(books, r, i, first) {
  const b = books.find(x => x.id === r.book_id);
  const ce = r.chapter_end ?? null;
  const name = part => `scriptures[${i}][${part}]`;
  return `<div class="passage ref-row" data-passage>
  <label>Book <select name="${name('book')}" data-part="book" ${first ? 'required' : ''}><option value="">— book —</option>${books.map(x => opt(x.id, r.book_id, x.name)).join('')}</select></label>
  <label>Ch <select name="${name('chapter_start')}" data-part="cs">${numOpts(b ? b.chapter_count : 0, r.chapter_start)}</select></label>
  <label>Vs <select name="${name('verse_start')}" data-part="vs">${numOpts(b && r.chapter_start ? b.verses[r.chapter_start - 1] : 0, r.verse_start)}</select></label>
  <span>to</span>
  <label>Ch <select name="${name('chapter_end')}" data-part="ce">${numOpts(b ? b.chapter_count : 0, ce)}</select></label>
  <label>Vs <select name="${name('verse_end')}" data-part="ve">${numOpts(b && (ce || r.chapter_start) ? b.verses[(ce || r.chapter_start) - 1] : 0, r.verse_end)}</select></label>
  <button type="button" class="linkbtn danger" data-action="remove-passage">Remove</button>
</div>`;
}

/** Add/edit video form. Several passages per video; tags typed as a comma list (admin.js adds chips). */
function videoForm({ books, subjects, tags, presenters, edit, draft, csrf }) {
  const d = draft || edit || {};
  const passages = (d.scriptures || []).length ? d.scriptures : [{}];
  const tagName = slug => (tags.find(t => t.slug === slug) || { name: slug }).name;
  const presenterId = d.presenter_id ?? (presenters[0] || {}).id;
  return `<form method="post" action="/admin/videos" class="card admin-form" id="video-form">
  ${csrfField(csrf)}
  ${edit ? `<input type="hidden" name="id" value="${edit.id}">` : ''}
  <h2>${edit ? `Edit “${esc(edit.title)}”` : 'Add a video'}</h2>
  <label>Facebook video link <input type="url" name="facebook_url" required maxlength="500" pattern="${esc(URL_PATTERN)}" data-fb-url
    placeholder="https://www.facebook.com/reel/… or /watch/?v=…" value="${esc(d.facebook_url)}"></label>
  <p class="hint">On Facebook: open the video → Share → Copy link. The video must be <strong>Public</strong> to play on this site.</p>
  <label>Title <input type="text" name="title" required maxlength="200" value="${esc(d.title)}"></label>
  <label>Description <textarea name="description" rows="3" maxlength="5000">${esc(d.description)}</textarea></label>
  <div class="form-row">
    <label>Subject (one per video)
      <select name="subject" required><option value="">— choose subject —</option>${subjects.map(s => opt(s.id, d.subject_id, s.name)).join('')}</select></label>
    ${presenters.length > 1
    ? `<label>Presenter <select name="presenter" required>${presenters.map(p => opt(p.id, presenterId, p.name)).join('')}</select></label>`
    : `<input type="hidden" name="presenter" value="${esc(presenterId)}">`}
  </div>
  <fieldset class="passages" data-passages data-next-index="${passages.length}"><legend>Scripture</legend>
    ${passages.map((r, i) => passageRow(books, r, i, i === 0)).join('')}
    <button type="button" class="linkbtn" data-action="add-passage">+ Add another passage</button>
    <p class="hint">Leave “to” blank for a single verse or whole chapter. An end chapter without an end verse runs to the end of that chapter.</p>
  </fieldset>
  <template id="passage-template">${passageRow(books, {}, '__i__', false)}</template>
  <script type="application/json" id="books-data">${jsonScript(books.map(b => ({ id: b.id, c: b.chapter_count, v: b.verses })))}</script>
  <label>Tags (comma-separated) <input type="text" name="tags" list="taglist" maxlength="500" data-tag-input placeholder="faith, healing, prayer" value="${esc((d.tags || []).map(tagName).join(', '))}">
  <datalist id="taglist">${tags.map(t => `<option value="${esc(t.name)}">`).join('')}</datalist></label>
  <label class="check"><input type="checkbox" name="vertical" data-vertical ${d.vertical ? 'checked' : ''}> Vertical video (Reel)</label>
  <label class="check"><input type="checkbox" name="featured" ${d.featured ? 'checked' : ''}> Feature on homepage</label>
  <button type="submit">${edit ? 'Save changes' : 'Add video'}</button>
  ${edit || draft ? '<a class="linkbtn" href="/admin">Cancel</a>' : ''}
</form>`;
}

const deleteForm = (action, csrf, question, label = 'Delete', extra = '') =>
  `<form method="post" action="${action}" class="inline" data-confirm="${esc(question)}">${csrfField(csrf)}${extra}<button class="linkbtn danger" type="submit">${label}</button></form>`;

// ---------- pages ----------
const views = {
  home({ votd, featured, subjects, total }) {
    return page('Home', `
${votdCard(votd)}
<section class="hero"><h1>Welcome</h1>
<p>${plural(total, 'video teaching')} — browse <a href="/videos">all videos</a>, or by <a href="/books">book of the Bible</a> or <a href="/tags">tag</a>.
<a href="/about">About the presenter</a>.</p></section>
${featured ? `<section><h2>Featured</h2>${videoCard(featured)}</section>` : ''}
<section class="card recent" data-recent hidden>
<div class="recent-head"><h2>Recently viewed</h2><button class="linkbtn" type="button" data-clear-history>Clear history</button></div>
<ul class="recent-list" data-recent-list></ul>
<p class="hint">Saved only in this browser.</p>
<template id="recent-template"><li><a class="recent-link"></a> <span class="hint recent-when"></span></li></template>
</section>
<section class="card"><h2>Subjects</h2><div>${subjects.map(s => `<a class="chip subject" href="/videos?subject=${s.id}">${esc(s.name)}</a>`).join(' ')}</div></section>`);
  },

  videoList(ctx) {
    const { list, total, page: p, pages, chips, url, votd, searchLabel, filters } = ctx;
    // A short description of this search, saved in the visitor's browser with the search itself
    const sortNames = { newest: 'newest first', oldest: 'oldest first', subject: 'by subject', title: 'by title' };
    const memoryLabel = [...chips.map(c => c.label), sortNames[filters && filters.sort]].filter(Boolean).join(' · ');
    return page('Videos', `
${votdCard(votd)}
<p class="notice restored" data-restored hidden>Showing your last search: <strong class="restored-label"></strong> ·
<a href="/videos" data-clear-search>Start a new search</a></p>
<div data-search-memory data-search-label="${esc(memoryLabel)}">
${filterForm(ctx)}
${chips.length ? `<div class="active-filters">${chips.map(c => `<a class="chip active" href="${esc(c.href)}" title="Remove filter">${esc(c.label)} ✕</a>`).join(' ')} <a class="linkbtn" href="/videos">Clear all</a></div>` : ''}
${searchLabel ? `<p class="hint">Including videos covering <strong>${esc(searchLabel)}</strong>.</p>` : ''}
<h2>${plural(total, 'video')}${pages > 1 ? ` <span class="hint">· page ${p} of ${pages}</span>` : ''}</h2>
<div class="grid">${list.map(videoCard).join('') || `<p>No videos match.${chips.length ? ' <a href="/videos">Clear filters</a>.' : ''}</p>`}</div>
${pager({ page: p, pages, url })}
</div>`);
  },

  videoDetail({ video: v }) {
    return page(v.title, `<p><a href="/videos">← All videos</a></p>
<article class="video-detail card" data-video-id="${v.id}" data-video-title="${esc(v.title)}">
<h1>${esc(v.title)}</h1>
<p class="notice viewed-banner" data-viewed-banner aria-live="polite" hidden></p>
<template id="viewed-banner-template"><span><span aria-hidden="true">👁</span> <span class="viewed-text"></span></span></template>
${(v.refs || []).length ? `<div class="watch${v.vertical ? ' vertical' : ''}">
<div class="watch-video">${player(v)}</div>
${passagePanel(v)}
</div>` : player(v)}
${(v.refs || []).length ? `<p class="refs">${v.refs.map(r => `<a class="ref-chip" href="${refHref(r)}">${esc(r.label)}</a>`).join(' · ')}</p>` : ''}
<p class="hint">${v.presenter ? `${esc(v.presenter.name)} · ` : ''}${fmtDate(v.published_at)}</p>
${v.description ? `<p class="desc">${esc(v.description)}</p>` : ''}
${v.subject ? `<a class="chip subject" href="/videos?subject=${v.subject.id}">${esc(v.subject.name)}</a>` : ''}
${(v.tagObjs || []).map(t => `<a class="chip tag" href="/videos?tag=${encodeURIComponent(t.slug)}">#${esc(t.name)}</a>`).join(' ')}
<p class="hint">If the video doesn’t play here, use “Watch on Facebook”.</p>
</article>`, { scripts: (v.refs || []).length ? ['/js/passage.js'] : [] });
  },

  about({ presenters, counts }) {
    const one = presenters.length === 1;
    const card = p => {
      const n = counts.get(p.id) || 0;
      const initials = p.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2);
      return `<article class="presenter card" id="presenter-${p.id}">
${p.photo ? `<img class="presenter-photo" src="${esc(p.photo)}" alt="${esc(p.name)}" width="180" height="180">` : `<div class="presenter-photo placeholder" aria-hidden="true">${esc(initials)}</div>`}
<div class="presenter-body">
<h${one ? 1 : 2}>${esc(p.name)}</h${one ? 1 : 2}>
${p.title ? `<p class="presenter-title">${esc(p.title)}</p>` : ''}
${p.pastor_since ? `<p class="presenter-years">Pastor since ${p.pastor_since} · ${plural(p.years, 'year')} in ministry</p>` : ''}
${p.bio ? p.bio.split(/\n\s*\n/).map(par => `<p>${esc(par).replace(/\n/g, '<br>')}</p>`).join('') : '<p class="hint">Background coming soon.</p>'}
${(p.education || []).length ? `<h3>Education</h3><ul class="education">${p.education.map(e => `<li><strong>${esc(e.degree)}</strong>${e.school ? `, ${esc(e.school)}` : ''}${e.year ? ` (${e.year})` : ''}</li>`).join('')}</ul>` : ''}
<p class="presenter-links">
<a href="${one ? '/videos' : `/videos?presenter=${p.id}`}">${plural(n, 'video teaching')} →</a>
${p.links && p.links.facebook ? ` · <a href="${esc(p.links.facebook)}" target="_blank" rel="noopener">Facebook ↗</a>` : ''}
${p.links && p.links.website ? ` · <a href="${esc(p.links.website)}" target="_blank" rel="noopener">Website ↗</a>` : ''}
</p></div></article>`;
    };
    return page(one ? `About ${presenters[0].name}` : 'About', `${one ? '' : '<h1>About the presenters</h1>'}${presenters.map(card).join('')}`);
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
<form method="post" action="/login" class="admin-form"><label>Passphrase <input type="password" name="password" required autocomplete="current-password" autofocus></label>
<button type="submit">Sign in</button></form>`}
</section>`);
  },

  admin(ctx) {
    const { list, total, all, filters: f, url, csrf, subjects, error } = ctx;
    const rows = list.map(v => `<tr>
<td><a href="/videos/${v.id}">${esc(v.title)}</a></td><td>${v.refs.map(r => esc(r.label)).join('; ')}</td><td>${esc(v.subject ? v.subject.name : '')}</td>
<td>${v.tagObjs.map(t => `#${esc(t.name)}`).join(' ')}</td>
<td>${v.featured ? '★' : ''}</td>
<td class="actions">
<a href="/admin/videos/${v.id}/edit">Edit</a>
<form method="post" action="/admin/videos/${v.id}/feature" class="inline">${csrfField(csrf)}<button class="linkbtn" type="submit">${v.featured ? 'Unfeature' : 'Feature'}</button></form>
${deleteForm(`/admin/videos/${v.id}/delete`, csrf, `Delete “${v.title}”? This can’t be undone.`)}
</td></tr>`).join('');
    return adminPage('Admin', ctx, `
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
${videoForm(ctx)}
<h2>All videos (${all})</h2>
<form method="get" action="/admin" class="filters card">
  <label class="grow">Search <input type="search" name="q" maxlength="200" value="${esc(f.q)}" placeholder="title, tag, or a verse like jn 3:16"></label>
  <label>Subject <select name="subject"><option value="">All</option>${subjects.map(s => opt(s.id, f.subject, s.name)).join('')}</select></label>
  <label>Sort <select name="sort">${opt('newest', f.sort, 'Newest first')}${opt('oldest', f.sort, 'Oldest first')}${opt('scripture', f.sort, 'By scripture')}${opt('title', f.sort, 'Title A–Z')}</select></label>
  <button type="submit">Search</button> ${f.q || f.subject ? '<a class="linkbtn" href="/admin">Reset</a>' : ''}
</form>
${total !== all ? `<p class="hint">${plural(total, 'match')}.</p>` : ''}
<div class="table-wrap"><table class="admin-table"><tr><th>Title</th><th>Scripture</th><th>Subject</th><th>Tags</th><th>★</th><th></th></tr>${rows}</table></div>
${pager({ ...ctx, url })}`);
  },

  /** Subjects or tags: add, rename, delete (merging into another when in use). */
  adminTaxonomy(ctx) {
    const { kind, items, counts, csrf, error } = ctx;
    const isSubject = kind === 'subjects';
    const noun = isSubject ? 'subject' : 'tag';
    const nameInput = (value = '') => `<input type="text" name="name" required maxlength="${NAME_MAX}" pattern="${esc(NAME_PATTERN)}" value="${esc(value)}" title="Letters, numbers, spaces and ' &amp; , . -">`;
    const rows = items.map(it => {
      const n = counts.get(it.key) || 0;
      const others = items.filter(o => o.key !== it.key);
      const replacement = n
        ? `<select name="replacement" ${isSubject ? 'required' : ''} aria-label="Move its videos to"><option value="">${isSubject ? '— move videos to —' : '— just remove it —'}</option>${others.map(o => `<option value="${esc(o.key)}">${isSubject ? '' : 'merge into #'}${esc(o.name)}</option>`).join('')}</select> `
        : '';
      const base = `/admin/${kind}/${encodeURIComponent(it.key)}`;
      return `<tr>
<td><form method="post" action="${base}/rename" class="rename-form admin-form">${csrfField(csrf)}${nameInput(it.name)} <button type="submit" class="small">Rename</button></form></td>
<td><a href="/videos?${isSubject ? 'subject' : 'tag'}=${encodeURIComponent(it.key)}">${plural(n, 'video')}</a></td>
<td>${deleteForm(`${base}/delete`, csrf, `Delete the ${noun} “${it.name}”?${n ? ` Its ${plural(n, 'video')} will be ${isSubject ? 'moved' : 'updated'}.` : ''}`, 'Delete', replacement)}</td>
</tr>`;
    }).join('');
    const title = isSubject ? 'Subjects' : 'Tags';
    return adminPage(title, ctx, `
<h1>${title}</h1>
<p class="hint">${isSubject ? 'Each video has one subject.' : 'A video can have many tags. Renaming keeps every link working.'}
Deleting a ${noun} that videos use ${isSubject ? 'moves those videos to another subject' : 'removes it from them, or merges it into another tag'}.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/admin/${kind}" class="card admin-form add-form">${csrfField(csrf)}
  <label>New ${noun} ${nameInput()}</label> <button type="submit">Add ${noun}</button></form>
<div class="table-wrap"><table class="admin-table"><tr><th>Name</th><th>Used by</th><th></th></tr>${rows || `<tr><td colspan="3">No ${kind} yet.</td></tr>`}</table></div>`);
  },

  adminPresenter(ctx) {
    const { presenter: p, csrf, error, saved } = ctx;
    const thisYear = new Date().getFullYear();
    const edu = (e, i) => `<div class="edu-row ref-row" data-edu>
  <label>Degree <input type="text" name="education[${i}][degree]" maxlength="${LIMITS.degree}" value="${esc(e.degree)}" placeholder="M.Div."></label>
  <label>School <input type="text" name="education[${i}][school]" maxlength="${LIMITS.school}" value="${esc(e.school)}"></label>
  <label>Year <input type="number" name="education[${i}][year]" min="1950" max="${thisYear}" step="1" value="${esc(e.year)}"></label>
  <button type="button" class="linkbtn danger" data-action="remove-row">Remove</button>
</div>`;
    const education = p.education || [];
    return adminPage('Presenter', ctx, `
<h1>Presenter: ${esc(p.name)}</h1>
<p class="hint">Shown on the public <a href="/about">About</a> page and on each video.</p>
${saved ? '<p class="notice" role="status">Saved.</p>' : ''}
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<section class="card photo-upload" data-photo-upload data-url="/admin/presenters/${p.id}/photo" data-csrf="${esc(csrf)}">
  <h2>Photo</h2>
  <img class="presenter-photo" data-photo-preview src="${esc(p.photo || '')}" alt="" width="180" height="180" ${p.photo ? '' : 'hidden'}>
  <label>Choose a photo (JPEG, PNG or WebP, up to 2 MB) <input type="file" accept="image/jpeg,image/png,image/webp" data-photo-input></label>
  <p class="hint" data-photo-status aria-live="polite"></p>
</section>
<form method="post" action="/admin/presenters/${p.id}" class="card admin-form">
  ${csrfField(csrf)}
  <label>Name <input type="text" name="name" required maxlength="${LIMITS.name}" value="${esc(p.name)}"></label>
  <label>Title <input type="text" name="title" maxlength="${LIMITS.title}" value="${esc(p.title)}" placeholder="Pastor"></label>
  <label>Pastor since (year) <input type="number" name="pastor_since" min="1950" max="${thisYear}" step="1" value="${esc(p.pastor_since)}"></label>
  <label>Background <textarea name="bio" rows="8" maxlength="${LIMITS.bio}" placeholder="Her story, calling and ministry. Leave a blank line between paragraphs.">${esc(p.bio)}</textarea></label>
  <fieldset data-rows data-next-index="${education.length}"><legend>Education</legend>
    ${education.map(edu).join('')}
    <button type="button" class="linkbtn" data-action="add-row">+ Add a degree</button>
  </fieldset>
  <template id="edu-template">${edu({}, '__i__')}</template>
  <label>Facebook profile link <input type="url" name="links[facebook]" maxlength="${LIMITS.url}" pattern="https://([a-z]+\\.)?facebook\\.com/.+" value="${esc(p.links && p.links.facebook)}" placeholder="https://www.facebook.com/…"></label>
  <label>Website <input type="url" name="links[website]" maxlength="${LIMITS.url}" pattern="https://.+" value="${esc(p.links && p.links.website)}" placeholder="https://…"></label>
  <button type="submit">Save presenter</button>
</form>`);
  },

  notFound(msg) {
    return page('Not found', `<h1>${msg ? 'Sorry' : 'Page not found'}</h1><p>${esc(msg || 'That page does not exist.')}</p><p><a href="/">Go home</a></p>`);
  }
};

module.exports = views;
module.exports.esc = esc;
