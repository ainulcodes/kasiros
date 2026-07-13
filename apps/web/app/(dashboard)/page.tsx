'use client';

import { useApi, type CapabilitiesResponse } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SalesSummaryCard } from '@/components/sales-summary';

export default function DashboardHome() {
  const { token, meta } = useAuth();
  const caps = useApi<CapabilitiesResponse>(token ? '/v1/admin/me/capabilities' : null);

  if (!caps.data) return null;

  const engines = caps.data.engines;
  const tenantPretty = caps.data.tenant.id;
  const hasPos = engines.some((e) => e.id === 'pos');
  const hasFinanceRead = engines.some((e) =>
    e.permissions.includes('finance.report.read')
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Welcome back, {meta?.display_name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Tenant <span className="font-mono">{tenantPretty}</span>{' '}
          {caps.data.plan && (
            <Badge variant="secondary" className="ml-1 align-middle">
              {caps.data.plan.id} · {caps.data.plan.status}
            </Badge>
          )}
        </p>
      </div>

      {hasPos && hasFinanceRead && <SalesSummaryCard />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {engines.map((e) => (
          <Card key={e.id}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">{e.name}</CardTitle>
                {e.side_car && <Badge variant="muted">side-car</Badge>}
              </div>
              <CardDescription>{e.permissions.length} permission(s)</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-1.5">
                {e.permissions.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    No permissions for your roles in this engine.
                  </span>
                ) : (
                  e.permissions.map((p) => (
                    <span
                      key={p}
                      className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                    >
                      {p}
                    </span>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
