/*
 * Site-wide browser entry point (loaded on every page as a module).
 * Modules are deferred, the page renders first and this runs after.
 */
import { VerseOfTheDay } from './votd.js';
import { fitPlayers } from './player.js';

document.querySelectorAll('[data-votd]').forEach(element => {
  new VerseOfTheDay(element).load();
});

fitPlayers(document.querySelectorAll('iframe[data-fb-player]'));
