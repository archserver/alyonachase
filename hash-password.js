#!/usr/bin/env node
// Usage: node hash-password.js "your passphrase here"
// Prints ADMIN_PASSWORD_HASH=... — put that line in your .env / cPanel env vars.
'use strict';
const crypto = require('crypto');
const pass = process.argv[2];
if (!pass || pass.length < 8) {
  console.error('Give a passphrase of at least 8 characters as the argument.');
  process.exit(1);
}
const N = 16384, r = 8, p = 1;
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(pass, salt, 64, { N, r, p });
console.log(`ADMIN_PASSWORD_HASH=scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${hash.toString('hex')}`);
