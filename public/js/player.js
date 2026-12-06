/*
 * Facebook's video plugin draws the video at the width/height given in its URL; it doesn't
 * follow the iframe's size. So once the page has laid out, set those numbers to each player
 * box's real size (e.g. a 330px-wide card on a phone).
 */

/** Return `src` with width/height replaced by the given size (in whole pixels). */
export function sizedSrc(src, width, height) {
  const url = new URL(src);
  url.searchParams.set('width', String(Math.round(width)));
  url.searchParams.set('height', String(Math.round(height)));
  return url.toString();
}

/** Re-point a player at its box's size, unless it's already within a few pixels. */
export function fit(iframe) {
  const box = iframe.parentElement.getBoundingClientRect();
  if (!box.width || !box.height) return; // hidden or not laid out yet
  const current = new URL(iframe.src).searchParams;
  const close = (a, b) => Math.abs(Number(a) - b) < 8;
  if (close(current.get('width'), box.width) && close(current.get('height'), box.height)) return;
  iframe.src = sizedSrc(iframe.src, box.width, box.height);
}

/**
 * Fit every player once, after layout. (Not again on resize: changing the src reloads the
 * player and would stop a video someone is watching.)
 */
export function fitPlayers(iframes) {
  [...iframes].forEach(fit);
}
