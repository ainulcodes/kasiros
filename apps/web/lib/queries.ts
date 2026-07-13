'use client';

// Lightweight client-side data hooks built on top of `apiCall`. We avoid pulling
// in TanStack Query for now; useEffect + state is enough for the surface we have
// and keeps the bundle small.

import { useCallback, useEffect, useState } from 'react';
import { apiCall, ApiCallError } from './api';
import { useAuth } from './auth';

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: ApiCallError | null;
  reload(): void;
};

export function useApi<T>(
  path: string | null,
  options: { search?: Record<string, string | undefined> } = {}
): AsyncState<T> {
  const { token } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiCallError | null>(null);
  const [counter, setCounter] = useState(0);

  // Stable JSON of search to use as effect dep without recomputing every render.
  const searchKey = options.search ? JSON.stringify(options.search) : '';

  useEffect(() => {
    if (!token || !path) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiCall<T>(path, { token, search: options.search })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: ApiCallError) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, token, searchKey, counter]);

  const reload = useCallback(() => setCounter((c) => c + 1), []);
  return { data, loading, error, reload };
}

export type CapabilitiesResponse = {
  tenant: {
    id: string;
    status: 'active' | 'suspended' | 'archived';
    suspend_reason: string | null;
  };
  plan: { id: string; status: string } | null;
  user: {
    id: string;
    external_id: string;
    roles: string[];
    outlets: string[];
    platform_roles: string[];
  };
  engines: { id: string; name: string; side_car: boolean; permissions: string[] }[];
};
