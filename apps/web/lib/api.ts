// Minimal typed fetch wrapper around the KasirOS API.
//
// Reads the JWT from the AuthProvider via getToken() (passed in to avoid React
// imports here so this can run in any context). Idempotency keys are
// auto-attached for mutating requests.

import { ulidish } from './utils';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export type ApiError = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
};

export class ApiCallError extends Error {
  constructor(
    public status: number,
    public body: { error?: ApiError } | unknown,
    public url: string
  ) {
    super(
      ((body as { error?: ApiError })?.error?.message ?? `HTTP ${status} on ${url}`)
    );
    this.name = 'ApiCallError';
  }
  get code(): string | undefined {
    return (this.body as { error?: ApiError })?.error?.code;
  }
}

export type ApiCallOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  search?: Record<string, string | undefined>;
  signal?: AbortSignal;
};

export async function apiCall<T>(path: string, opts: ApiCallOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const url = new URL(path, API_BASE_URL);
  if (opts.search) {
    for (const [k, v] of Object.entries(opts.search)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, v);
    }
  }

  const headers: Record<string, string> = {
    accept: 'application/json',
    // Bypass ngrok's free-tier browser interstitial when the API is tunneled
    // through *.ngrok-free.dev / *.ngrok-free.app. Harmless on other hosts.
    'ngrok-skip-browser-warning': 'true'
  };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
    headers['idempotency-key'] = ulidish();
  }

  const res = await fetch(url, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal
  });

  let body: unknown;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    throw new ApiCallError(res.status, body, url.toString());
  }
  return body as T;
}
