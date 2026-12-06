/*
 * Bible passage panel on a video page (loaded only there, as a module).
 * The server renders an empty panel with data-src="/api/videos/:id/passages"; this fetches
 * the passage text in the background (so the video shows first), then fills a scrolling box
 * from the #verse-template <template>. Videos with several passages get a tab per passage.
 */

export const RETRY_DELAY_MS = 4000;

export class PassagePanel {
  /**
   * @param {HTMLElement} element  the [data-passage-panel] section
   * @param {object} [options]
   * @param {Function} [options.fetchFn]
   * @param {number} [options.retryDelayMs]
   */
  constructor(element, { fetchFn = globalThis.fetch.bind(globalThis), retryDelayMs = RETRY_DELAY_MS } = {}) {
    this.el = element;
    this.fetchFn = fetchFn;
    this.retryDelayMs = retryDelayMs;
    this.tabs = element.querySelector('.passage-tabs');
    this.scroll = element.querySelector('.passage-scroll');
    this.credit = element.querySelector('.passage-credit');
    this.template = element.querySelector('#verse-template');
    this.passages = [];
    // one listener for every tab button (event delegation)
    this.tabs.addEventListener('click', event => {
      const tab = event.target.closest('[data-index]');
      if (tab) this.show(Number(tab.dataset.index));
    });
  }

  /** Fetch and show the passages; one retry after a short wait, then a friendly message. */
  async load(attempt = 0) {
    try {
      const response = await this.fetchFn(this.el.dataset.src, { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.passages)) throw new Error(data.error || `HTTP ${response.status}`);
      this.passages = data.passages;
      this.renderTabs();
      this.show(0);
    } catch (error) {
      if (attempt < 1) {
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs));
        return this.load(attempt + 1);
      }
      console.warn('Passage text unavailable:', error.message);
      this.scroll.dataset.state = 'error';
      this.scroll.replaceChildren(this.message('The passage text is unavailable right now. Please try again later.'));
    }
  }

  renderTabs() {
    this.tabs.hidden = this.passages.length < 2;
    this.tabs.replaceChildren(...this.passages.map((passage, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'passage-tab';
      button.setAttribute('role', 'tab');
      button.dataset.index = String(index);
      button.textContent = passage.label;
      return button;
    }));
  }

  /** Show passage `index` in the scroll box. */
  show(index) {
    const passage = this.passages[index];
    if (!passage) return;
    [...this.tabs.children].forEach((tab, i) => tab.setAttribute('aria-selected', String(i === index)));

    const nodes = [];
    const title = document.createElement('h2');
    title.className = 'passage-title';
    title.textContent = passage.label;
    nodes.push(title);

    if (passage.error) {
      nodes.push(this.message(passage.error));
    } else {
      const multiChapter = passage.chapters.length > 1;
      passage.chapters.forEach(({ chapter, verses }) => {
        if (multiChapter) nodes.push(this.heading('h3', `Chapter ${chapter}`, 'passage-chapter'));
        verses.forEach(verse => {
          if (verse.heading) nodes.push(this.heading('h4', verse.heading, 'passage-heading'));
          nodes.push(this.verse(verse));
        });
      });
      if (passage.truncated) nodes.push(this.message('This passage is long, so only the first chapters are shown here.'));
    }
    this.scroll.replaceChildren(...nodes);
    this.scroll.scrollTop = 0;
    this.scroll.dataset.state = 'ready';
    this.credit.hidden = !passage.translation;
    this.credit.textContent = passage.translation ? `${passage.translation} · bible.helloao.org` : '';
  }

  /** One verse, cloned from the <template>. */
  verse({ verse, text, para }) {
    const node = this.template.content.firstElementChild.cloneNode(true);
    node.dataset.verse = String(verse);
    if (para) node.classList.add('para');
    node.querySelector('.vnum').textContent = verse;
    node.querySelector('.vtext').textContent = text;
    return node;
  }

  heading(tag, text, className) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  message(text) {
    const node = document.createElement('p');
    node.className = 'hint';
    node.textContent = text;
    return node;
  }
}

if (typeof document !== 'undefined') {
  document.querySelectorAll('[data-passage-panel]').forEach(element => new PassagePanel(element).load());
}
