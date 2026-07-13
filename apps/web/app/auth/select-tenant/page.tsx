'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Store } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default function SelectTenantPage() {
  const { token, meta, switchTenant, logout } = useAuth();
  const router = useRouter();
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Bounce off this page if the user shouldn't be here.
  // Stay if: tenant member of >1 tenants. Platform identities never reach
  // this page (they have no tenants).
  useEffect(() => {
    if (!token) {
      router.replace('/login');
      return;
    }
    if (!meta) return;
    if (meta.tenants.length < 2) {
      router.replace(
        meta.tenants.length === 0 && (meta.platform_roles?.length ?? 0) > 0 ? '/platform' : '/'
      );
    }
  }, [token, meta, router]);

  async function onPick(tenantId: string) {
    setBusyTenantId(tenantId);
    setErr(null);
    try {
      // If we're already on this tenant, just go home.
      if (meta?.tid !== tenantId) {
        await switchTenant(tenantId);
      }
      router.replace('/');
    } catch (caught) {
      setErr(caught instanceof Error ? caught.message : 'Switch failed');
    } finally {
      setBusyTenantId(null);
    }
  }

  if (!meta) return null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Choose a workspace</CardTitle>
          <CardDescription>
            Pick a workspace to continue — you can switch any time from the sidebar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
          <ul className="space-y-2">
            {meta.tenants.map((t) => {
              const isActive = t.tenantId === meta.tid;
              return (
                <li key={t.tenantId}>
                  <button
                    type="button"
                    onClick={() => onPick(t.tenantId)}
                    disabled={!!busyTenantId}
                    className={`flex w-full items-center justify-between gap-3 rounded-md border p-4 text-left transition-colors ${
                      isActive ? 'border-primary bg-primary/5' : 'hover:bg-accent'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Store className="h-5 w-5 text-muted-foreground" />
                      <div>
                        <div className="font-medium">{t.name}</div>
                        <div className="flex gap-1.5 text-xs text-muted-foreground">
                          {t.roles.length > 0 ? (
                            t.roles.map((r) => <Badge key={r} variant="outline">{r}</Badge>)
                          ) : (
                            <span>no roles assigned</span>
                          )}
                        </div>
                      </div>
                    </div>
                    {busyTenantId === t.tenantId ? (
                      <span className="text-sm text-muted-foreground">Switching…</span>
                    ) : isActive ? (
                      <Badge>Current</Badge>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end pt-2 text-xs">
            <button
              type="button"
              onClick={() => { logout(); router.replace('/login'); }}
              className="text-muted-foreground hover:text-foreground"
            >
              Sign out
            </button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
