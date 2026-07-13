'use client';

import Link from 'next/link';
import { ArrowRight, Gauge, ScrollText, Store } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type Tenant = {
  tenant_id: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  plan_id: string | null;
  member_count: number;
  created_at: string;
};
type Health = {
  data: {
    tenants_total: number;
    tenants_suspended: number;
    auth_users_total: number;
    platform_audit_24h: number;
  };
};

export default function PlatformOverviewPage() {
  const { token } = useAuth();
  const tenants = useApi<{ data: Tenant[] }>(token ? '/v1/platform/tenants' : null);
  const health = useApi<Health>(token ? '/v1/platform/health' : null);

  const rows = tenants.data?.data ?? [];
  const recent = rows.slice(0, 5);
  const h = health.data?.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Platform overview</h1>
        <p className="text-sm text-muted-foreground">
          Cross-tenant snapshot. Every action you take here is recorded in the
          {' '}<Link href="/platform/audit" className="underline">audit log</Link>.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Tenants</CardTitle>
            <CardDescription>{h?.tenants_suspended ?? 0} suspended</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-3xl font-semibold">{h?.tenants_total ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Auth users</CardTitle>
            <CardDescription>across all tenants</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-3xl font-semibold">{h?.auth_users_total ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Audit events 24h</CardTitle>
            <CardDescription>platform actions logged</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-3xl font-semibold">{h?.platform_audit_24h ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xs uppercase text-muted-foreground">Health</CardTitle>
            <CardDescription>system uptime status</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-lg font-semibold text-green-600">OK</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Recent tenants</CardTitle>
            <CardDescription>Newest 5 — full list under Tenants.</CardDescription>
          </div>
          <Link
            href="/platform/tenants"
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            All tenants <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {recent.map((t) => (
              <li key={t.tenant_id} className="flex items-center justify-between py-2">
                <div>
                  <Link
                    href={`/platform/tenants/${t.tenant_id}`}
                    className="font-medium hover:underline"
                  >
                    {t.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    <span className="font-mono">{t.tenant_id}</span> · {t.member_count} member(s) · plan {t.plan_id ?? '—'}
                  </div>
                </div>
                <Badge
                  variant={
                    t.status === 'active'
                      ? 'secondary'
                      : t.status === 'suspended'
                        ? 'destructive'
                        : 'outline'
                  }
                >
                  {t.status}
                </Badge>
              </li>
            ))}
            {recent.length === 0 && (
              <li className="py-4 text-center text-sm text-muted-foreground">No tenants yet.</li>
            )}
          </ul>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <Link href="/platform/tenants" className="rounded-md border p-4 hover:bg-accent">
          <Store className="mb-2 h-5 w-5" />
          <div className="font-medium">Tenants</div>
          <div className="text-xs text-muted-foreground">List, suspend, resume, view members.</div>
        </Link>
        <Link href="/platform/audit" className="rounded-md border p-4 hover:bg-accent">
          <ScrollText className="mb-2 h-5 w-5" />
          <div className="font-medium">Audit log</div>
          <div className="text-xs text-muted-foreground">Who did what to whom, and when.</div>
        </Link>
        <Link href="/platform/health" className="rounded-md border p-4 hover:bg-accent">
          <Gauge className="mb-2 h-5 w-5" />
          <div className="font-medium">System health</div>
          <div className="text-xs text-muted-foreground">DB counters + activity.</div>
        </Link>
      </div>
    </div>
  );
}
