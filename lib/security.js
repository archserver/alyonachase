'use strict';
/*
 * Admin security: signed session cookies, CSRF tokens, login lockout and
 * security headers.
 *
 * Session cookie value: admin.<version>.<expiresMs>.<hmac>
 *   <version> comes from data/settings.json. Logging out increments it, so every cookie
 *   issued before then stops working, on every device.
 * CSRF token: HMAC of the session cookie value. Admin forms send it as a hidden "_csrf"
 *   field; fetch() calls send it in an "X-CSRF-Token" header. A page on another site
 *   can't read it, so it can't forge an admin POST.
 */
const crypto = require('crypto');

const SESSION_DAYS = 7;
const MIN_SECRET_LENGTH = 32;

/**
 * Work out the signing secret. Production requires SESSION_SECRET and ADMIN_PASSWORD_HASH
 * app refuses to start without them. In development a random secret is generated (sessions reset on restart).
 */
function resolveSecret(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const secret = env.SESSION_SECRET || '';
  if (production) {
    const problems = [];
    if (secret.length < MIN_SECRET_LENGTH) problems.push(`SESSION_SECRET must be set to at least ${MIN_SECRET_LENGTH} random characters`);
    if (!env.ADMIN_PASSWORD_HASH) problems.push('ADMIN_PASSWORD_HASH must be set (run: node hash-password.js "your passphrase")');
    if (problems.length) throw new Error('Refusing to start in production: ' + problems.join('; ') + '.');
  }
  return secret || crypto.randomBytes(32).toString('hex');
}

/** Constant-time comparison of two strings (false for different lengths). */
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * @param {object} o
 * @param {string} o.secret
 * @param {() => number} o.getVersion  current session version (from settings.json)
 * @param {() => number} [o.now]
 */
function createSessions({ secret, getVersion, now = Date.now }) {
  const hmac = text => crypto.createHmac('sha256', secret).update(text).digest('hex');

  function make() {
    const body = `admin.${getVersion()}.${now() + SESSION_DAYS * 24 * 3600 * 1000}`;
    return `${body}.${hmac(body)}`;
  }

  function check(value) {
    const parts = String(value || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'admin') return false;
    const [, version, expires, sig] = parts;
    if (!safeEqual(hmac(parts.slice(0, 3).join('.')), sig)) return false;
    return +version === getVersion() && +expires > now();
  }

  const csrfToken = session => hmac('csrf:' + session);
  const checkCsrf = (session, token) => !!session && !!token && safeEqual(csrfToken(session), token);

  return { make, check, csrfToken, checkCsrf, maxAgeSeconds: SESSION_DAYS * 24 * 3600 };
}

/**
 * Login lockout: after `maxFails` wrong passphrases from one address, that address is
 * locked for `lockMs`. Old entries are pruned and the map is capped, so a flood of
 * addresses can't grow memory without limit.
 */
function createLoginLimiter({ maxFails = 5, lockMs = 15 * 60 * 1000, forgetMs = 60 * 60 * 1000, maxEntries = 5000, now = Date.now } = {}) {
  const attempts = new Map();

  function prune() {
    const t = now();
    for (const [ip, a] of attempts) if (a.lockedUntil <= t && t - a.lastAt > forgetMs) attempts.delete(ip);
    // Still too big: drop the oldest entries (a Map iterates in insertion order).
    while (attempts.size > maxEntries) attempts.delete(attempts.keys().next().value);
  }

  /** Minutes left on a lock (0 = not locked). */
  function lockedMinutes(ip) {
    const a = attempts.get(ip);
    return a && a.lockedUntil > now() ? Math.ceil((a.lockedUntil - now()) / 60000) : 0;
  }

  function fail(ip) {
    const a = attempts.get(ip) || { fails: 0, lockedUntil: 0, lastAt: 0 };
    a.lastAt = now();
    if (++a.fails >= maxFails) { a.lockedUntil = now() + lockMs; a.fails = 0; }
    attempts.delete(ip); // re-insert so the newest entries survive the cap
    attempts.set(ip, a);
    prune();
  }

  const succeed = ip => attempts.delete(ip);
  return { lockedMinutes, fail, succeed, get size() { return attempts.size; } };
}

/** Headers sent on every response. */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY'); // older browsers
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'"); // nobody may frame this site
  next();
}

/** Read one cookie from the request. */
function getCookie(req, name) {
  const pair = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(name + '='));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : '';
}

module.exports = { resolveSecret, createSessions, createLoginLimiter, securityHeaders, getCookie, safeEqual, MIN_SECRET_LENGTH };
