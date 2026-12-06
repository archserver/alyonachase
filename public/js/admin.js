/*
 * Admin page behaviour (loaded only on /admin pages, as a module).
 * Everything here is an enhancement: every form still submits and validates on the server
 * without JavaScript.
 *   PassageEditor   — add/remove scripture rows (<template>), Book → Chapter → Verse dropdowns
 *   RowList         — add/remove simple rows (presenter education)
 *   TagInput        — tags as removable chips, with suggestions from GET /api/admin/tags
 *   PhotoUploader   — presenter photo upload with fetch (POST, raw image body)
 *   confirm forms   — <form data-confirm="..."> asks before submitting (delete buttons)
 *   Reel detection  — pasting a Reel link ticks "Vertical video"
 */

/** Fill a <select> with "" plus 1..n, keeping the current value when it still fits. */
function fillNumbers(select, n, keep = false) {
  const current = keep ? select.value : '';
  select.replaceChildren(new Option('', ''), ...Array.from({ length: n }, (_, i) => new Option(String(i + 1), String(i + 1))));
  select.value = current && +current <= n ? current : '';
  select.disabled = n === 0;
}

/** Clone a <template>, replacing the "__i__" placeholder in field names with `index`. */
function cloneRow(template, index) {
  const fragment = template.content.cloneNode(true);
  fragment.querySelectorAll('[name]').forEach(field => {
    field.name = field.name.replace('__i__', String(index));
  });
  return fragment;
}

class PassageEditor {
  /** @param {HTMLElement} fieldset [data-passages] */
  constructor(fieldset) {
    this.fieldset = fieldset;
    this.template = document.getElementById('passage-template');
    const data = document.getElementById('books-data');
    this.books = new Map(JSON.parse(data ? data.textContent : '[]').map(b => [b.id, b]));
    this.nextIndex = Number(fieldset.dataset.nextIndex) || 1;
    // one listener each for every row, now and future (event delegation)
    fieldset.addEventListener('change', event => this.onChange(event));
    fieldset.addEventListener('click', event => this.onClick(event));
    this.updateRemoveButtons();
  }

  rows() { return [...this.fieldset.querySelectorAll('[data-passage]')]; }

  onChange(event) {
    const part = event.target.dataset.part;
    const row = event.target.closest('[data-passage]');
    if (!part || !row) return;
    const field = name => row.querySelector(`[data-part="${name}"]`);
    const book = this.books.get(Number(field('book').value));
    const versesIn = chapter => (book && chapter ? book.v[chapter - 1] : 0);
    if (part === 'book') {
      fillNumbers(field('cs'), book ? book.c : 0);
      fillNumbers(field('ce'), book ? book.c : 0);
      fillNumbers(field('vs'), 0);
      fillNumbers(field('ve'), 0);
    } else if (part === 'cs') {
      fillNumbers(field('vs'), versesIn(Number(field('cs').value)));
      // With no end chapter chosen, the end verse is in the start chapter (e.g. 3:16–18).
      if (!field('ce').value) fillNumbers(field('ve'), versesIn(Number(field('cs').value)), true);
    } else if (part === 'ce') {
      fillNumbers(field('ve'), versesIn(Number(field('ce').value || field('cs').value)), true);
    }
  }

  onClick(event) {
    const action = event.target.dataset.action;
    if (action === 'add-passage') {
      const fragment = cloneRow(this.template, this.nextIndex++);
      event.target.before(fragment);
      this.rows().at(-1).querySelector('[data-part="book"]').focus();
    } else if (action === 'remove-passage' && this.rows().length > 1) {
      event.target.closest('[data-passage]').remove();
      this.rows()[0].querySelector('[data-part="book"]').required = true;
    }
    this.updateRemoveButtons();
  }

  /** The last remaining passage can't be removed (every video needs one). */
  updateRemoveButtons() {
    const rows = this.rows();
    rows.forEach(row => { row.querySelector('[data-action="remove-passage"]').hidden = rows.length === 1; });
  }
}

/** Generic add/remove rows from a <template> (used for presenter education). */
class RowList {
  constructor(container, template) {
    this.container = container;
    this.template = template;
    this.nextIndex = Number(container.dataset.nextIndex) || 0;
    container.addEventListener('click', event => {
      if (event.target.dataset.action === 'add-row') {
        event.target.before(cloneRow(this.template, this.nextIndex++));
      } else if (event.target.dataset.action === 'remove-row') {
        event.target.closest('[data-edu]').remove();
      }
    });
  }
}

class TagInput {
  /** @param {HTMLInputElement} input the plain comma-separated field (stays the value that's submitted) */
  constructor(input) {
    this.input = input;
    this.tags = input.value.split(',').map(t => t.trim()).filter(Boolean);
    this.suggestions = [];

    // Build: [chips…][entry box], and hide the original field (it keeps the submitted value).
    this.box = document.createElement('div');
    this.box.className = 'tag-box';
    this.chips = document.createElement('span');
    this.chips.className = 'tag-chips';
    this.entry = document.createElement('input');
    this.entry.type = 'text';
    this.entry.maxLength = 40;
    this.entry.placeholder = 'Type a tag, press Enter';
    this.entry.setAttribute('list', input.getAttribute('list') || '');
    this.entry.setAttribute('aria-label', 'Add a tag');
    this.box.append(this.chips, this.entry);
    input.after(this.box);
    input.hidden = true;

    this.entry.addEventListener('keydown', event => this.onKey(event));
    this.entry.addEventListener('change', () => this.addFromEntry()); // picking a datalist suggestion
    this.entry.addEventListener('blur', () => this.addFromEntry());
    this.chips.addEventListener('click', event => {
      const chip = event.target.closest('[data-tag]');
      if (chip) this.remove(chip.dataset.tag);
    });
    this.render();
    this.loadSuggestions();
  }

  /** Fresh tag names from the server (GET JSON); the server-rendered list is the fallback. */
  async loadSuggestions() {
    try {
      const res = await fetch('/api/admin/tags', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.suggestions = (await res.json()).map(t => t.name);
      const list = document.getElementById(this.input.getAttribute('list'));
      if (list) list.replaceChildren(...this.suggestions.map(name => new Option(name)));
    } catch (error) {
      console.warn('Tag suggestions unavailable:', error.message);
    }
  }

  onKey(event) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault(); // Enter would submit the whole form
      this.addFromEntry();
    } else if (event.key === 'Backspace' && !this.entry.value && this.tags.length) {
      this.remove(this.tags.at(-1));
    }
  }

  addFromEntry() {
    const name = this.entry.value.replace(/,/g, ' ').trim().replace(/\s+/g, ' ');
    this.entry.value = '';
    if (!name) return;
    // Use the existing spelling of a known tag ("hope" → "Hope").
    const known = this.suggestions.find(s => s.toLowerCase() === name.toLowerCase());
    const tag = known || name;
    if (!this.tags.some(t => t.toLowerCase() === tag.toLowerCase())) this.tags.push(tag);
    this.render();
  }

  remove(tag) {
    this.tags = this.tags.filter(t => t !== tag);
    this.render();
  }

  render() {
    this.chips.replaceChildren(...this.tags.map(tag => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip tag';
      chip.dataset.tag = tag;
      chip.title = `Remove ${tag}`;
      chip.textContent = `#${tag} ✕`;
      return chip;
    }));
    this.input.value = this.tags.join(', ');
  }
}

class PhotoUploader {
  static MAX_BYTES = 2 * 1024 * 1024;
  static TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  constructor(section) {
    this.url = section.dataset.url;
    this.csrf = section.dataset.csrf;
    this.preview = section.querySelector('[data-photo-preview]');
    this.status = section.querySelector('[data-photo-status]');
    this.input = section.querySelector('[data-photo-input]');
    this.input.addEventListener('change', () => this.upload(this.input.files[0]));
  }

  say(message, isError = false) {
    this.status.textContent = message;
    this.status.classList.toggle('error-text', isError);
  }

  async upload(file) {
    if (!file) return;
    if (!PhotoUploader.TYPES.includes(file.type)) return this.say('Choose a JPEG, PNG or WebP image.', true);
    if (file.size > PhotoUploader.MAX_BYTES) return this.say('That photo is over 2 MB. Choose a smaller one.', true);
    this.say('Uploading…');
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': file.type, 'X-CSRF-Token': this.csrf, Accept: 'application/json' },
        body: file
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Upload failed (HTTP ${res.status}).`);
      this.preview.src = body.photo;
      this.preview.hidden = false;
      this.say('Photo saved.');
    } catch (error) {
      this.say(error.message, true);
    } finally {
      this.input.value = '';
    }
  }
}

// ---------- wire up whatever this page has ----------
document.querySelectorAll('[data-passages]').forEach(fieldset => new PassageEditor(fieldset));
document.querySelectorAll('[data-tag-input]').forEach(input => new TagInput(input));
document.querySelectorAll('[data-photo-upload]').forEach(section => new PhotoUploader(section));
const eduTemplate = document.getElementById('edu-template');
document.querySelectorAll('[data-rows]').forEach(container => new RowList(container, eduTemplate));

// Ask before destructive actions (no inline onsubmit handlers).
document.addEventListener('submit', event => {
  const question = event.target.dataset && event.target.dataset.confirm;
  if (question && !window.confirm(question)) event.preventDefault();
});

// A pasted Reel link ticks "Vertical video" (the admin can still untick it).
const urlField = document.querySelector('[data-fb-url]');
const verticalBox = document.querySelector('[data-vertical]');
if (urlField && verticalBox) {
  urlField.addEventListener('change', () => {
    if (/facebook\.com\/(reel\/|share\/r\/)/i.test(urlField.value)) verticalBox.checked = true;
  });
}
