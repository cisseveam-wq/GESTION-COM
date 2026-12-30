const RAW_API_BASE =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).trim()
    : '';

export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, '');

export const BACKEND_UNREACHABLE_MESSAGE =
  "Le serveur Node.js (/api) est inaccessible. Sur Hostinger, déployez l'application comme Web App Node.js (commande de démarrage : npm start), ou définissez VITE_API_BASE_URL vers l'URL publique du serveur backend avant de compiler.";

export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalized = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function resolveWsUrl(wsPath = '/ws'): string {
  const normalized = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  if (API_BASE_URL) {
    try {
      const parsed = new URL(API_BASE_URL);
      const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${protocol}//${parsed.host}${normalized}`;
    } catch {
      // fall through to same-origin host
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalized}`;
}

export function isHtmlContentType(contentType: string): boolean {
  return contentType.toLowerCase().includes('text/html');
}
