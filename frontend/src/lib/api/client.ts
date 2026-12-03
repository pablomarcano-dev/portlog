import { accessTokenStore } from '../auth/accessTokenStore';
import { ApiError } from './errors';

const BASE_URL = import.meta.env.VITE_API_URL as string;

/** Nest returns JSON error envelopes; display their message without JSON syntax. */
async function responseError(res: Response): Promise<ApiError> {
  const text = await res.text();
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === 'object' && body !== null && 'message' in body) {
      const message = body.message;
      if (typeof message === 'string' && message.trim()) return new ApiError(res.status, message);
      if (Array.isArray(message) && message.length && message.every((m) => typeof m === 'string'))
        return new ApiError(res.status, message.join('\n'));
    }
  } catch {
    // Plain-text proxy errors remain readable.
  }
  return new ApiError(res.status, text || res.statusText || 'Request failed');
}

// Single-flight refresh promise to prevent token stampede on concurrent 401s
let refreshInFlight: Promise<string> | null = null;

async function doRefresh(): Promise<string> {
  const res = await fetch(`${BASE_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'Token refresh failed');
  }
  // Inline parse — avoids circular import with queries.ts which imports apiRequest
  const body = (await res.json()) as { accessToken?: unknown };
  if (typeof body.accessToken !== 'string') {
    throw new ApiError(0, 'Invalid refresh response shape');
  }
  return body.accessToken;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = accessTokenStore.get();

  const headers: Record<string, string> = {
    ...(options.body != null ? { 'Content-Type': 'application/json' } : {}),
    ...(token !== null ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  // 401 on non-auth endpoints → attempt single-flight refresh then retry once
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (refreshInFlight === null) {
      refreshInFlight = doRefresh().finally(() => {
        refreshInFlight = null;
      });
    }

    let newToken: string;
    try {
      newToken = await refreshInFlight;
    } catch (err) {
      accessTokenStore.set(null);
      throw err;
    }

    accessTokenStore.set(newToken);

    // Retry original request with the new token
    const retryHeaders: Record<string, string> = {
      ...headers,
      Authorization: `Bearer ${newToken}`,
    };
    const retryRes = await fetch(`${BASE_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers: retryHeaders,
    });

    if (!retryRes.ok) {
      throw await responseError(retryRes);
    }

    if (retryRes.status === 204 || retryRes.headers.get('content-length') === '0') {
      return undefined as T;
    }

    return retryRes.json() as Promise<T>;
  }

  if (!res.ok) {
    throw await responseError(res);
  }

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

/**
 * Multipart upload. Unlike apiRequest, this must NOT set Content-Type — the
 * browser sets `multipart/form-data` with the correct boundary for a FormData
 * body. Shares the single-flight refresh + retry-once behaviour.
 */
export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const buildHeaders = (tok: string | null): Record<string, string> =>
    tok !== null ? { Authorization: `Bearer ${tok}` } : {};

  let res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: buildHeaders(accessTokenStore.get()),
    body: formData,
  });

  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (refreshInFlight === null) {
      refreshInFlight = doRefresh().finally(() => {
        refreshInFlight = null;
      });
    }

    let newToken: string;
    try {
      newToken = await refreshInFlight;
    } catch (err) {
      accessTokenStore.set(null);
      throw err;
    }

    accessTokenStore.set(newToken);
    res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: buildHeaders(newToken),
      body: formData,
    });
  }

  if (!res.ok) {
    throw await responseError(res);
  }

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

export async function apiRequestBlob(path: string): Promise<Blob> {
  const token = accessTokenStore.get();
  const headers: Record<string, string> = {
    ...(token !== null ? { Authorization: `Bearer ${token}` } : {}),
  };

  let res = await fetch(`${BASE_URL}${path}`, { credentials: 'include', headers });

  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (refreshInFlight === null) {
      refreshInFlight = doRefresh().finally(() => {
        refreshInFlight = null;
      });
    }

    let newToken: string;
    try {
      newToken = await refreshInFlight;
    } catch (err) {
      accessTokenStore.set(null);
      throw err;
    }

    accessTokenStore.set(newToken);
    res = await fetch(`${BASE_URL}${path}`, {
      credentials: 'include',
      headers: { ...headers, Authorization: `Bearer ${newToken}` },
    });
  }

  if (!res.ok) {
    throw await responseError(res);
  }

  return res.blob();
}
