import {
  BACKEND_UNREACHABLE_MESSAGE,
  isHtmlContentType,
  resolveApiUrl,
} from './apiBase';
import {
  enqueueMutation,
  isNetworkError,
  makeTempId,
  type OfflineEntityType,
  type QueuedMutation,
} from './offlineStore';

const SESSION_TOKEN_KEY = 'taj_session_token';

function readStoredToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (token) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

let inMemoryToken: string | null = readStoredToken();
let currentOwnerUid: string | null = null;
let onQueueChangedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  writeStoredToken(token);
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setOfflineOwner(uid: string | null, onQueueChanged?: () => void): void {
  currentOwnerUid = uid;
  onQueueChangedCallback = onQueueChanged ?? null;
}

export interface ApiFetchOptions extends RequestInit {
  queueOffline?: boolean;
  offlineLabel?: string;
  tempId?: string;
  tempEntity?: OfflineEntityType;
}

function parseJsonBody(body: BodyInit | null | undefined): unknown {
  if (typeof body !== 'string') return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

async function queueRequestForOffline(
  url: string,
  options: ApiFetchOptions
): Promise<{ id?: string; queued: true }> {
  const method = (options.method || 'POST').toUpperCase() as QueuedMutation['method'];
  const parsedBody = parseJsonBody(options.body);
  const tempId = options.tempId || (method === 'POST' ? makeTempId(options.tempEntity || 'item') : undefined);
  const item: QueuedMutation = {
    id: makeTempId('q'),
    ownerUid: currentOwnerUid!,
    url,
    method,
    body: parsedBody,
    label: options.offlineLabel || `${method} ${url}`,
    tempId,
    tempEntity: options.tempEntity,
    createdAt: new Date().toISOString(),
    retryCount: 0,
  };
  await enqueueMutation(item);
  onQueueChangedCallback?.();
  return { id: tempId, queued: true };
}

export async function apiFetch<T = unknown>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const {
    queueOffline = false,
    offlineLabel,
    tempId,
    tempEntity,
    ...fetchInit
  } = options;

  const method = (fetchInit.method || 'GET').toUpperCase();
  const canQueue =
    queueOffline &&
    Boolean(currentOwnerUid) &&
    (method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE');

  // If browser reports offline, queue immediately instead of stalling on fetch timeout
  if (canQueue && typeof navigator !== 'undefined' && !navigator.onLine) {
    return (await queueRequestForOffline(url, {
      ...options,
      offlineLabel,
      tempId,
      tempEntity,
    })) as unknown as T;
  }

  const headers = new Headers(fetchInit.headers || {});
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (fetchInit.body && !(fetchInit.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const targetUrl = resolveApiUrl(url);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...fetchInit,
      headers,
    });
  } catch (err) {
    if (canQueue && isNetworkError(err)) {
      return (await queueRequestForOffline(url, {
        ...options,
        offlineLabel,
        tempId,
        tempEntity,
      })) as unknown as T;
    }
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errorMessage = `Erreur serveur (${res.status})`;
    if (contentType.includes('application/json')) {
      try {
        const errJson = (await res.json()) as { error?: string };
        if (errJson?.error) errorMessage = errJson.error;
      } catch {
        // ignore parse error
      }
    } else if (isHtmlContentType(contentType) || res.status === 404 || res.status === 502 || res.status === 503) {
      errorMessage = BACKEND_UNREACHABLE_MESSAGE;
    }
    throw new Error(errorMessage);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  if (isHtmlContentType(contentType) && url.startsWith('/api/')) {
    throw new Error(BACKEND_UNREACHABLE_MESSAGE);
  }
  return undefined as unknown as T;
}

export { resolveApiUrl, resolveWsUrl } from './apiBase';
