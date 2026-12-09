import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser stubs so auth.js can run in Node.
const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const session = mem(), local = mem();
let requested = 0;
globalThis.window = {
  sessionStorage: session, localStorage: local,
  google: { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken: () => { requested++; } }), revoke: (_t, cb) => cb?.() } } },
};
globalThis.document = {};

const auth = await import('../js/auth.js');

test('a valid saved token is reused after a page refresh (no prompt)', async () => {
  session.setItem('lep.token', JSON.stringify({ token: 'abc', expiresAt: Date.now() + 30 * 60 * 1000 }));
  await auth.initAuth('client-id');
  assert.equal(auth.signedIn(), true);
  assert.equal(await auth.getToken(), 'abc');
  assert.equal(requested, 0, 'must not open Google when a token is saved');
});

test('signing out clears the saved token and the signed-in-before flag', () => {
  local.setItem('lep.signedInBefore', '1');
  assert.equal(auth.signedInBefore(), true);
  auth.signOut();
  assert.equal(auth.signedIn(), false);
  assert.equal(session.getItem('lep.token'), null);
  assert.equal(auth.signedInBefore(), false);
});

test('an expired saved token is discarded and a renewal is requested', async () => {
  session.setItem('lep.token', JSON.stringify({ token: 'old', expiresAt: Date.now() - 1000 }));
  await auth.initAuth('client-id');
  assert.equal(auth.signedIn(), false);
  assert.equal(session.getItem('lep.token'), null);
  auth.getToken({ interactive: false }).catch(() => {});
  assert.equal(requested, 1);
});
