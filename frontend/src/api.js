import { TOKEN_KEY } from './account-helpers.js';

export function getToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Private browsing or blocked storage: the session will not persist.
  }
}

export function clearToken() {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore blocked storage.
  }
}

export function authHeaders(extra = {}) {
  const token = getToken();
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra
  };
}

let redirectingUnauthorized = false;

export async function authorizedFetch(path, options = {}) {
  const { headers = {}, ...rest } = options;
  const response = await fetch(path, {
    ...rest,
    headers: authHeaders(headers)
  });
  if (response.status === 401 && !redirectingUnauthorized) {
    redirectingUnauthorized = true;
    clearToken();
    redirectToLogin(window.location.pathname + window.location.search);
  }
  return response;
}

export async function apiFetch(path, { method = 'GET', body, token, headers = {} } = {}) {
  const authToken = token !== undefined ? token : getToken();
  const requestHeaders = {
    Accept: 'application/json',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...headers
  };
  const response = await fetch(path, {
    method,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const message = data && typeof data === 'object' && data.error
      ? data.error
      : typeof data === 'string' && data.trim()
        ? data.trim()
        : `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return { status: response.status, data };
}

export function redirectToLogin(next = '/dashboard') {
  const safeNext = next && next.startsWith('/') && !next.startsWith('//')
    ? next
    : '/dashboard';
  window.location.assign(`/login?next=${encodeURIComponent(safeNext)}`);
}
