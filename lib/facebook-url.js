'use strict';
/*
 * Facebook video links: accepts different formats (desktop, mobile, the app's * Share → Copy link, Reels)
 *
 * Share links hide the id, which can't be looked up offline; they embed.
 * 
 */

const FB_HOSTS = /^(?:www\.|m\.|web\.|mbasic\.)?facebook\.com$/i;

/**
 * @returns {{ url: string, id: string|null, kind: 'video'|'reel'|'share', vertical: boolean }
 *          | { error: string }}
 */
function parseFacebookUrl(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch (_) { return { error: 'Paste the full video link, starting with https://' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'Paste the full video link, starting with https://' };
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, '');

  if (host === 'fb.watch' && /^\/[\w-]+$/.test(path)) {
    return { url: `https://fb.watch${path}/`, id: null, kind: 'share', vertical: false };
  }
  if (!FB_HOSTS.test(host)) return { error: 'The link must be a facebook.com or fb.watch video link.' };

  const base = 'https://www.facebook.com';
  let m;
  if ((m = path.match(/^\/reel\/(\d+)$/))) return { url: `${base}/reel/${m[1]}`, id: m[1], kind: 'reel', vertical: true };
  if (/^\/watch$/.test(path) && /^\d+$/.test(u.searchParams.get('v') || '')) {
    const id = u.searchParams.get('v');
    return { url: `${base}/watch/?v=${id}`, id, kind: 'video', vertical: false };
  }
  if ((m = path.match(/^\/([\w.-]+)\/videos\/(?:[^/]+\/)?(\d+)$/))) {
    return { url: `${base}/${m[1]}/videos/${m[2]}/`, id: m[2], kind: 'video', vertical: false };
  }
  if ((m = path.match(/^\/share\/([vr])\/([\w-]+)$/))) {
    return { url: `${base}/share/${m[1]}/${m[2]}/`, id: null, kind: 'share', vertical: m[1] === 'r' };
  }
  return { error: 'That Facebook link isn\'t a video. On the video, use Share → Copy link, or copy the address of the video page.' };
}

/** The numeric Facebook video id in a URL, or null. */
function facebookVideoId(url) {
  const r = parseFacebookUrl(url);
  return r.error ? null : r.id;
}

/** True for Reels (vertical video), used when the record has no explicit "vertical" setting. */
const isVerticalUrl = url => { const r = parseFacebookUrl(url); return !r.error && r.vertical; };

/** HTML pattern attribute value matching the accepted URL's (the server still re-checks). */
const URL_PATTERN = 'https?://(www\\.|m\\.|web\\.|mbasic\\.)?(facebook\\.com|fb\\.watch)/.+';

module.exports = { parseFacebookUrl, facebookVideoId, isVerticalUrl, URL_PATTERN };
