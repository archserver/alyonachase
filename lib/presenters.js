'use strict';
/*
 * Presenters (data/presenters.json): who teaches in the videos.
 * [{ id, name, title, bio, education: [{ degree, school, year }], pastor_since, photo, links: { facebook, website } }]
 * A list so guest speakers can be added later. Videos point at one with presenter_id.
 *
 * The photo is uploaded separately (raw image POST). The file type is checked from its first
 * bytes, never trusted from the browser.
 */

const LIMITS = { name: 80, title: 80, bio: 4000, degree: 100, school: 100, url: 300, education: 10 };
const MIN_YEAR = 1950;

class PresenterError extends Error {}

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim().replace(/\r\n/g, '\n');
  if (required && !s) throw new PresenterError(`${label} is required.`);
  if (s.length > max) throw new PresenterError(`${label} must be ${max} characters or fewer.`);
  return s;
};

const year = (v, label, now) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const max = new Date(now).getFullYear();
  if (!/^\d{4}$/.test(s) || +s < MIN_YEAR || +s > max) throw new PresenterError(`${label} must be a year from ${MIN_YEAR} to ${max}.`);
  return +s;
};

const httpsUrl = (v, label, hostRe) => {
  const s = text(v, LIMITS.url, label);
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch (_) { throw new PresenterError(`${label} must be a full link starting with https://`); }
  if (u.protocol !== 'https:') throw new PresenterError(`${label} must start with https://`);
  if (hostRe && !hostRe.test(u.hostname)) throw new PresenterError(`${label} must be a facebook.com link.`);
  return u.toString();
};

/**
 * Validate a posted presenter form and merge it into `existing`.
 * education arrives as education[i][degree|school|year]; empty rows are dropped.
 */
function cleanPresenter(body, existing, now = Date.now()) {
  const rows = Object.values(body.education || {}).filter(r => r && (r.degree || r.school || r.year));
  if (rows.length > LIMITS.education) throw new PresenterError(`At most ${LIMITS.education} education entries.`);
  const links = body.links || {};
  return {
    ...existing,
    name: text(body.name, LIMITS.name, 'Name', true),
    title: text(body.title, LIMITS.title, 'Title'),
    bio: text(body.bio, LIMITS.bio, 'Background'),
    education: rows.map((r, i) => ({
      degree: text(r.degree, LIMITS.degree, `Degree ${i + 1}`, true),
      school: text(r.school, LIMITS.school, `School ${i + 1}`),
      year: year(r.year, `Year ${i + 1}`, now)
    })),
    pastor_since: year(body.pastor_since, 'Pastor since', now),
    links: {
      facebook: httpsUrl(links.facebook, 'Facebook link', /(^|\.)facebook\.com$/i),
      website: httpsUrl(links.website, 'Website')
    }
  };
}

/** Whole years from `since` to now (null when unknown). */
const yearsSince = (since, now = Date.now()) => (since ? Math.max(0, new Date(now).getFullYear() - since) : null);

/** Image type from the file's first bytes: 'jpg' | 'png' | 'webp' | null. */
function imageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const PLACEHOLDER = {
  id: 1, name: 'Alyona Chase', title: 'Pastor', bio: '', education: [], pastor_since: null, photo: null,
  links: { facebook: '', website: '' }
};

module.exports = { PresenterError, cleanPresenter, yearsSince, imageType, LIMITS, PLACEHOLDER };
