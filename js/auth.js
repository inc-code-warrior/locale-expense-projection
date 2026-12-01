// Google sign-in (Identity Services token flow). Read-only scope; no backend, nothing stored.
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const GIS = 'https://accounts.google.com/gsi/client';

let tokenClient = null;
let token = null;
let expiresAt = 0;
let pending = null;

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
  await loadScript();
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPE,
    callback: (resp) => {
      if (resp.error) { pending?.reject(new Error(resp.error_description || resp.error)); }
      else {
        token = resp.access_token;
        expiresAt = Date.now() + (Number(resp.expires_in) - 60) * 1000;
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
export function signOut() {
  if (token) window.google.accounts.oauth2.revoke(token, () => {});
  token = null; expiresAt = 0;
}
