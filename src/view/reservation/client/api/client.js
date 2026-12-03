// The web only talks to the API Gateway (API_BASE_URL=/api/v1), never to individual services.
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

let accessToken = null;
let onUnauthorized = null;

export function setToken(token) {
  accessToken = token;
}

export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

export function newKey() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export class ApiError extends Error {
  constructor(status, code, message, details = {}, requestId) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export async function api(path, { method = 'GET', body, query, ifMatch, idempotencyKey } = {}) {
  const url = new URL(API_BASE_URL + path, window.location.origin);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  }

  const headers = { Accept: 'application/json', 'X-Request-Id': newKey() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (ifMatch !== undefined) headers['If-Match'] = `"${ifMatch}"`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let res;
  try {
    res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được máy chủ. Kiểm tra mạng hoặc API Gateway.');
  }
  if (res.status === 204) return null;

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON body (e.g. gateway HTML error) */
  }
  if (!res.ok) {
    const error = payload?.error;
    if (res.status === 401 && accessToken && onUnauthorized) onUnauthorized();
    throw new ApiError(
      res.status,
      error?.code || `HTTP_${res.status}`,
      error?.message || `Máy chủ trả lỗi ${res.status}`,
      error?.details || {},
      payload?.requestId || res.headers.get('X-Request-Id'),
    );
  }
  return payload;
}
