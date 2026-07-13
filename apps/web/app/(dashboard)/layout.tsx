'use client';

import { useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useApi, type CapabilitiesResponse } from '@/lib/queries';
import { Sidebar } from '@/components/sidebar';
import { ApiCallError } from '@/lib/api';
import { startDrainLoop } from '@/lib/sync';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { token, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !token) router.replace('/login');
  }, [loading, token, router]);

  // Start the offline-sync drain loop once we have a token. It polls /sync/operations
  // every 15s and on `window.online`, pushing any pending POS ops from IndexedDB.
  useEffect(() => {
    if (!token) return;
    return startDrainLoop(() => token);
  }, [token]);

  const caps = useApi<CapabilitiesResponse>(token ? '/v1/admin/me/capabilities' : null);

  // 409 BOOTSTRAP_REQUIRED → onboarding flow.
  useEffect(() => {
    if (caps.error instanceof ApiCallError && caps.error.status === 409) {
      router.replace('/onboarding');
    }
  }, [caps.error, router]);

  const activeEngines = useMemo(
    () => new Set(caps.data?.engines.map((e) => e.id) ?? []),
    [caps.data]
  );
  // Flatten every permission the current user's roles unlock across all
  // active engines. Sidebar hides any nav item whose `requires` isn't in here.
  const userPermissions = useMemo(
    () => new Set(caps.data?.engines.flatMap((e) => e.permissions) ?? []),
    [caps.data]
  );

  if (loading || !token) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }

  if (caps.error instanceof ApiCallError && caps.error.status !== 409) {
    return (
      <div className="flex h-screen items-center justify-center p-8 text-sm text-destructive">
        {caps.error.code ?? 'Error'}: {caps.error.message}
      </div>
    );
  }

  if (!caps.data) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        Loading capabilities…
      </div>
    );
  }

  const suspendedStatus = caps.data.tenant.status;
  const suspendReason = caps.data.tenant.suspend_reason;

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar
        activeEngines={activeEngines}
        userPermissions={userPermissions}
      />
      <main className="flex-1 overflow-y-auto bg-muted/20">
        {suspendedStatus !== 'active' && (
          <div className="border-b bg-destructive/10 px-6 py-3 text-sm text-destructive">
            <div className="mx-auto max-w-6xl">
              <strong className="font-semibold">
                {suspendedStatus === 'archived'
                  ? 'This workspace is archived.'
                  : 'This workspace is suspended.'}
              </strong>{' '}
              {suspendReason && <span className="opacity-90">{suspendReason}</span>}{' '}
              Most actions will fail. Contact support to restore access.
            </div>
          </div>
        )}
        <div className="mx-auto max-w-6xl p-6">{children}</div>
      </main>
    </div>
  );
}
