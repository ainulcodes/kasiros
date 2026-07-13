'use client';

import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';

type Health = {
  data: {
    tenants_total: number;
    tenants_suspended: number;
    auth_users_total: number;
    platform_audit_24h: number;
  };
};

export default function PlatformHealthPage() {
  const { token } = useAuth();
  const health = useApi<Health>(token ? '/v1/platform/health' : null);
  const h = health.data?.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">System health</h1>
        <p className="text-sm text-muted-foreground">
          Live counters from the DB. Use this for at-a-glance status; the
          Audit log has the per-event detail.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Tenants</CardTitle>
            <CardDescription>{h?.tenants_suspended ?? 0} currently suspended</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-4xl font-semibold">{h?.tenants_total ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Auth users</CardTitle>
            <CardDescription>Total accounts (any tenant or platform)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-4xl font-semibold">{h?.auth_users_total ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Platform activity (24h)</CardTitle>
            <CardDescription>Platform audit events in the last 24 hours</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-4xl font-semibold">{h?.platform_audit_24h ?? '—'}</div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
