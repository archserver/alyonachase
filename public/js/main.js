/*
 * Site-wide browser entry point (loaded on every page as a module).
 * Modules are deferred, the page renders first and this runs after.
 */
import { VerseOfTheDay } from './votd.js';
import { fitPlayers } from './player.js';
import { initHistory, markViewedCards, initRecentList } from './history.js';

document.querySelectorAll('[data-votd]').forEach(element => {
  new VerseOfTheDay(element).load();
});

fitPlayers(document.querySelectorAll('iframe[data-fb-player]'));

// Viewed videos and the remembered search (localStorage; see history.js)
initHistory(document);

// Coming Back from a video page can show the saved page without re-running scripts,
// so refresh the "✓ Viewed" badges and the "Recently viewed" list when it's shown again.
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  markViewedCards(document);
  initRecentList(document);
});
