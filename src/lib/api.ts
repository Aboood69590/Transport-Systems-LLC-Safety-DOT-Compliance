import { clearGmailAccessToken, getGmailAccessToken, getIdToken, getLocalSessionToken } from './firebase';
import { dedupRequest } from './requestDedup';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { includeGmailToken?: boolean } = {}
): Promise<T> {
  const { includeGmailToken = false, headers: customHeaders, method = 'GET', ...rest } = options;

  const exec = async (): Promise<T> => {
    const token = getLocalSessionToken() || (await getIdToken());
    const headers = new Headers(customHeaders);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (includeGmailToken) {
      const gmailToken = getGmailAccessToken();
      if (gmailToken) {
        headers.set('X-Gmail-Access-Token', gmailToken);
      }
    }
    if (rest.body && typeof rest.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const timeoutMs = method.toUpperCase() === 'GET' ? 45_000 : 60_000;
    const ownsController = !rest.signal;
    const controller = ownsController ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let resp: Response;
    try {
      resp = await fetch(path, {
        method,
        headers,
        ...rest,
        signal: rest.signal || controller?.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError' && ownsController) {
        throw new ApiError(
          'Server took too long to respond. If the service is waking from sleep, please try again.',
          504,
          'REQUEST_TIMEOUT'
        );
      }
      throw err;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
    const text = await resp.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        const isHtml = /^\s*</i.test(text);
        data = {
          error: isHtml
            ? resp.status === 504
              ? 'Request timed out (HTTP 504). Please try again.'
              : `Server temporarily unavailable (HTTP ${resp.status}).`
            : text.slice(0, 200),
        };
      }
    }

    if (!resp.ok) {
      if (includeGmailToken && (resp.status === 401 || resp.status === 403)) {
        // Keep Firebase session check distinct from expired Gmail token
        if (String(data.error || '').toLowerCase().includes('gmail')) {
          clearGmailAccessToken();
        }
      }
      throw new ApiError(
        String(data.error || `Request failed (${resp.status})`),
        resp.status,
        typeof data.code === 'string' ? data.code : undefined
      );
    }
    return data as T;
  };

  if (method.toUpperCase() === 'GET') {
    return dedupRequest<T>(`${method}:${path}:${includeGmailToken ? 'g' : 'n'}`, exec);
  }
  return exec();
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const token = getLocalSessionToken() || (await getIdToken());
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const resp = await fetch(path, { headers });
  if (!resp.ok) {
    let msg = `Download failed (${resp.status})`;
    try {
      const errData = (await resp.json()) as { error?: string };
      if (errData.error) msg = errData.error;
    } catch {
      // ignore parse failure
    }
    throw new ApiError(msg, resp.status);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escape = (v: string | number | null | undefined): string => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
