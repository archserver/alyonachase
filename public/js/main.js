/*
 * Site-wide browser entry point (loaded on every page as a module).
 * Modules are deferred automatically, so the page renders first and this runs after.
 */
import { VerseOfTheDay } from './votd.js';

document.querySelectorAll('[data-votd]').forEach(element => {
  new VerseOfTheDay(element).load();
});
