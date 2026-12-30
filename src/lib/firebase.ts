import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Optional Gmail OAuth send helper only (all database storage uses Supabase).
const app = getApps().some((a) => a.name === '[DEFAULT]')
  ? getApp()
  : initializeApp({
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      appId: firebaseConfig.appId,
    });

export const auth = getAuth(app);

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const gmailProvider = new GoogleAuthProvider();
gmailProvider.addScope(GMAIL_SEND_SCOPE);
gmailProvider.setCustomParameters({ prompt: 'consent select_account' });

// Strict in-memory cache for Gmail OAuth access token (never localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;
let cachedGmailEmail: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGmailAccessToken = null;
    cachedGmailEmail = null;
  }
});

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function getConnectedGmailEmail(): string | null {
  return cachedGmailEmail;
}

export function clearGmailAccessToken(): void {
  cachedGmailAccessToken = null;
  cachedGmailEmail = null;
}

export async function connectGmailAccount(): Promise<{ email: string; accessToken: string }> {
  const isGoogleUser = Boolean(
    auth.currentUser?.providerData.some((p) => p.providerId === 'google.com')
  );
  const result =
    isGoogleUser && auth.currentUser
      ? await reauthenticateWithPopup(auth.currentUser, gmailProvider)
      : await signInWithPopup(auth, gmailProvider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error("Impossible d'obtenir le jeton d'envoi Gmail.");
  }

  cachedGmailAccessToken = credential.accessToken;
  cachedGmailEmail = result.user.email || cachedGmailEmail || 'Compte Gmail connecté';
  return {
    email: cachedGmailEmail,
    accessToken: cachedGmailAccessToken,
  };
}
