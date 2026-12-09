// Google sign-in (Identity Services token flow). Read-only scope; no backend.
//
// The access token (valid about an hour) is kept in sessionStorage so a page refresh does not
// ask you to sign in again. sessionStorage is cleared when the tab closes. A small localStorage
// flag remembers that this browser signed in before, so a quiet renewal can be attempted.
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const GIS = 'https://accounts.google.com/gsi/client';
const TOKEN_KEY = 'lep.token';
const SEEN_KEY = 'lep.signedInBefore';

let tokenClient = null;
let token = null;
let expiresAt = 0;
let pending = null;

const store = (kind) => { try { return window[kind]; } catch { return null; } };

function restore() {
  try {
    const raw = store('sessionStorage')?.getItem(TOKEN_KEY);
    if (!raw) return;
    const t = JSON.parse(raw);
    if (t?.token && Date.now() < t.expiresAt) { token = t.token; expiresAt = t.expiresAt; }
    else store('sessionStorage')?.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable (private window): fall back to signing in each time */ }
}

function persist() {
  try {
    store('sessionStorage')?.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt }));
    store('localStorage')?.setItem(SEEN_KEY, '1');
  } catch { /* ignore */ }
}

function loadScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = GIS; s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'));
    document.head.appendChild(s);
  });
}

export async function initAuth(clientId) {
  restore();
  await loadScript();
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPE,
    callback: (resp) => {
      if (resp.error) { pending?.reject(new Error(resp.error_description || resp.error)); }
      else {
        token = resp.access_token;
        expiresAt = Date.now() + (Number(resp.expires_in) - 60) * 1000;
        persist();
        pending?.resolve(token);
      }
      pending = null;
    },
    error_callback: (err) => { pending?.reject(new Error(err.type || 'Sign-in cancelled')); pending = null; },
  });
}

/** interactive=true opens the Google popup; false tries silently (used for refresh). */
export function getToken({ interactive = false } = {}) {
  if (token && Date.now() < expiresAt) return Promise.resolve(token);
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    tokenClient.requestAccessToken({ prompt: interactive ? 'select_account' : '' });
  });
}

export const signedIn = () => !!token && Date.now() < expiresAt;
export const signedInBefore = () => { try { return store('localStorage')?.getItem(SEEN_KEY) === '1'; } catch { return false; } };

export function signOut() {
  if (token) window.google.accounts.oauth2.revoke(token, () => {});
  token = null; expiresAt = 0;
  try { store('sessionStorage')?.removeItem(TOKEN_KEY); store('localStorage')?.removeItem(SEEN_KEY); } catch { /* ignore */ }
}
