import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Use HTTP long-polling so proxied/sandboxed iframe connections don't stall on WebChannel timeouts
export const db = initializeFirestore(
  app,
  { experimentalForceLongPolling: true },
  firebaseConfig.firestoreDatabaseId
);
export const storage = getStorage(app);

// Hold Gmail OAuth access token and optional local session JWT strictly in JS memory — never localStorage or sessionStorage.
let memoryGmailAccessToken: string | null = null;
let memoryLocalSessionToken: string | null = null;

export function setLocalSessionToken(token: string | null): void {
  memoryLocalSessionToken = token;
}

export function getLocalSessionToken(): string | null {
  return memoryLocalSessionToken;
}

export function clearLocalSessionToken(): void {
  memoryLocalSessionToken = null;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (!firebaseConfig.projectId || !firebaseConfig.apiKey || !firebaseConfig.firestoreDatabaseId) {
    console.error('Please check your Firebase configuration.');
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn(
        'Cloud Firestore backend could not be reached right now; operating in offline mode until connectivity is restored.'
      );
    }
  }
}
void testConnection();

function createGoogleProvider(includePromptSelect = false): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(GMAIL_READONLY_SCOPE);
  if (includePromptSelect) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, createGoogleProvider(true));
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    memoryGmailAccessToken = credential.accessToken;
  }
  return result.user;
}

export async function requestGmailAccess(): Promise<string | null> {
  const provider = createGoogleProvider(false);
  const params: Record<string, string> = { prompt: 'consent' };
  if (auth.currentUser?.email) {
    params.login_hint = auth.currentUser.email;
  }
  provider.setCustomParameters(params);
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    memoryGmailAccessToken = credential.accessToken;
  }
  return memoryGmailAccessToken;
}

export function getGmailAccessToken(): string | null {
  return memoryGmailAccessToken;
}

export function clearGmailAccessToken(): void {
  memoryGmailAccessToken = null;
}

export async function getIdToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken(forceRefresh);
}

export async function signOutUser(): Promise<void> {
  memoryGmailAccessToken = null;
  memoryLocalSessionToken = null;
  await signOut(auth);
}

export { onAuthStateChanged, type User };
