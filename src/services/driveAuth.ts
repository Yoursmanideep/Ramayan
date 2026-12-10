import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
const SESSION_TOKEN_KEY = 'ramayana_drive_access_token';
const SESSION_EMAIL_KEY = 'ramayana_drive_email';

let cachedAccessToken: string | null = (() => {
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
})();

async function syncTokenToBackend(token: string, email?: string | null) {
  try {
    await fetch('/api/drive/credentials/browser-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: token, email: email || undefined }),
    });
  } catch {
    // Non-fatal
  }
}

export function initDriveAuth(
  onAuthSuccess: (user: User, token: string) => void,
  onAuthCleared: () => void
) {
  // Verify persistent session with server first so expired 401 tokens are purged immediately
  void fetch('/api/drive/session-token')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { connected?: boolean; accessToken?: string } | null) => {
      if (data && data.connected === false) {
        cachedAccessToken = null;
        try {
          window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
          window.sessionStorage.removeItem(SESSION_EMAIL_KEY);
        } catch {
          // Ignore storage error
        }
        onAuthCleared();
        return;
      }
      if (data?.connected && data.accessToken) {
        cachedAccessToken = data.accessToken;
        try {
          window.sessionStorage.setItem(SESSION_TOKEN_KEY, data.accessToken);
        } catch {
          // Ignore storage limit
        }
        if (auth.currentUser) {
          onAuthSuccess(auth.currentUser, data.accessToken);
        }
      }
    })
    .catch(() => {});

  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess(user, cachedAccessToken);
    } else if (!isSigningIn && !cachedAccessToken) {
      onAuthCleared();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Drive access token was not returned by sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    try {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, credential.accessToken);
      if (result.user.email) {
        window.sessionStorage.setItem(SESSION_EMAIL_KEY, result.user.email);
      }
    } catch {
      // Ignore storage error
    }
    await syncTokenToBackend(credential.accessToken, result.user.email);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    window.sessionStorage.removeItem(SESSION_EMAIL_KEY);
  } catch {
    // Ignore
  }
  await auth.signOut();
}
