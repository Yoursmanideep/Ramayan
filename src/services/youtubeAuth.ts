import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { connectYouTubeWithToken, type YouTubeChannelSummary, type YouTubePlaylist } from '../types/youtubeApi';

// Keep YouTube OAuth scopes isolated from Google Drive scopes (Google blocks combining them in one OAuth grant)
const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.readonly',
];

function getFirebaseAuth() {
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  return getAuth(app);
}

export async function signInWithGoogleForYouTube(): Promise<{
  connected: boolean;
  channel: YouTubeChannelSummary;
  playlists: YouTubePlaylist[];
}> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of YOUTUBE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent select_account' });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Google sign-in succeeded, but no YouTube OAuth access token was returned.');
  }

  return connectYouTubeWithToken(accessToken);
}

export async function signOutFirebaseYouTube(): Promise<void> {
  try {
    await signOut(getFirebaseAuth());
  } catch {
    // Ignore client sign-out error
  }
}
