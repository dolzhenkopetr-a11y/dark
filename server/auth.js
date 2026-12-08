'use strict';
// Stateless signed token auth. Token = <userId>.<hmac> ; verified with a secret.
const crypto = require('crypto');

const SECRET = process.env.TOKEN_SECRET || 'dark-secret-change-me-please';

function makeToken(userId) {
  const sig = crypto.createHmac('sha256', SECRET).update(String(userId)).digest('hex');
  return userId + '.' + sig;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const idx = token.lastIndexOf('.');
  if (idx <= 0) return null;
  const id = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac('sha256', SECRET).update(String(id)).digest('hex');
  // constant-time-ish compare
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  return id;
}
module.exports = { makeToken, verifyToken };
