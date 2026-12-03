import { API_ENDPOINTS, envConfig } from '../config/env';
import { tokenManager } from './tokenManager';

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN_ERROR', details = null, isNetworkError = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isNetworkError = isNetworkError;
  }
}

const DEFAULT_TIMEOUT_MS = 12000;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
let activeRefreshPromise = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function refreshSessionSingleFlight() {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  const refreshToken = tokenManager.getRefreshToken?.();
  if (!refreshToken) {
    return null;
  }

  activeRefreshPromise = (async () => {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const resp = await fetch(`${envConfig.apiBaseUrl}${API_ENDPOINTS.AUTH_REFRESH}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        if (resp.status === 401) {
          tokenManager.clearSession();
        }
        return null;
      }
      const data = await resp.json().catch(() => null);
      if (!data?.access_token) {
        return null;
      }
      const existingUser = tokenManager.getUserSession();
      const nextUser = data.user
        ? {
            ...(existingUser || {}),
            id: data.user.id || existingUser?.id,
            phone: data.user.phone_e164 || existingUser?.phone,
            status: data.user.status || existingUser?.status,
          }
        : existingUser;
      tokenManager.setSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken,
        user: nextUser,
      });
      return data.access_token;
    } catch {
      return null;
    } finally {
      clearTimeout(timerId);
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

/**
 * Dedicated HTTP client with auth interceptor, automatic single-flight refresh on 401,
 * timeout, retry handling, and normalized errors.
 */
export async function apiRequest(
  path,
  {
    method = 'GET',
    body,
    headers = {},
    retries = 1,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    skipAuth = false,
    _retriedAfterRefresh = false,
  } = {}
) {
  const url = path.startsWith('http') ? path : `${envConfig.apiBaseUrl}${path}`;

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  // Authentication interceptor
  if (!skipAuth) {
    const token = tokenManager.getAccessToken();
    if (token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
  }

  let attempt = 0;
  let lastError = null;

  while (attempt <= retries) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: body !== undefined ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
        signal: controller.signal,
      });

      clearTimeout(timerId);

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

      if (!response.ok) {
        if (response.status === 401 && !skipAuth) {
          if (!_retriedAfterRefresh) {
            const refreshed = await refreshSessionSingleFlight();
            if (refreshed) {
              return apiRequest(path, {
                method,
                body,
                headers,
                retries,
                timeoutMs,
                skipAuth,
                _retriedAfterRefresh: true,
              });
            }
          }
          tokenManager.clearSession();
        }

        const error = new ApiError(
          payload?.message || payload?.detail || `Request failed with status ${response.status}`,
          {
            status: response.status,
            code: payload?.code || `HTTP_${response.status}`,
            details: payload,
          }
        );

        if (RETRYABLE_STATUSES.has(response.status) && attempt < retries && method === 'GET') {
          attempt += 1;
          await sleep(300 * attempt);
          lastError = error;
          continue;
        }
        throw error;
      }

      return payload;
    } catch (err) {
      clearTimeout(timerId);

      if (err instanceof ApiError) {
        throw err;
      }

      const isTimeout = err?.name === 'AbortError';
      const networkError = new ApiError(
        isTimeout
          ? 'The server took too long to respond. Please check your connection and retry.'
          : 'Unable to reach UMRN backend service. Check your network or API configuration.',
        {
          status: 0,
          code: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
          isNetworkError: true,
        }
      );

      if (attempt < retries && method === 'GET') {
        attempt += 1;
        await sleep(350 * attempt);
        lastError = networkError;
        continue;
      }

      throw lastError || networkError;
    }
  }

  throw lastError;
}

export const apiClient = {
  get: (path, options) => apiRequest(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiRequest(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => apiRequest(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => apiRequest(path, { ...options, method: 'DELETE' }),
};
