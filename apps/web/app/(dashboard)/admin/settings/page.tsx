'use client';

import { useState } from 'react';
import { Check, Power, PowerOff } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/dialog';

type Subscription = {
  tenantId: string;
  planId: string;
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
};

type EngineRow = {
  id: string;
  name: string;
  depends_on: string[];
  side_car: boolean;
  default_plan: string | null;
  status: 'active' | 'disabled' | 'grace' | 'not_granted';
  enabled_at: string | null;
  disabled_at: string | null;
  config: Record<string, unknown>;
};

const PLANS = [
  { id: 'starter',    label: 'Starter',    desc: 'admin · master · pos' },
  { id: 'pro',        label: 'Pro',        desc: '+ inventory · finance · crm' },
  { id: 'enterprise', label: 'Enterprise', desc: 'every engine' },
  { id: 'custom',     label: 'Custom',     desc: 'à la carte (admin only by default)' }
] as const;

type PendingAction =
  | { kind: 'enable'; engineId: string; depends: string[] }
  | { kind: 'disable'; engineId: string }
  | { kind: 'plan'; planId: string };

export default function SettingsPage() {
  const { token } = useAuth();
  const subscription = useApi<{ data: Subscription }>(token ? '/v1/admin/subscription' : null);
  const engines = useApi<{ data: EngineRow[] }>(token ? '/v1/admin/engines' : null);

  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const currentPlan = subscription.data?.data?.planId;
  const engineList = engines.data?.data ?? [];
  const activeEngineIds = new Set(engineList.filter((e) => e.status === 'active').map((e) => e.id));

  function askEnable(engine: EngineRow) {
    // Only flag dependencies that aren't already active.
    const transitiveOff: string[] = [];
    function visit(id: string) {
      const meta = engineList.find((e) => e.id === id);
      if (!meta) return;
      for (const d of meta.depends_on) {
        if (!activeEngineIds.has(d) && !transitiveOff.includes(d)) {
          transitiveOff.push(d);
          visit(d);
        }
      }
    }
    visit(engine.id);
    setPending({ kind: 'enable', engineId: engine.id, depends: transitiveOff });
  }

  function askDisable(engine: EngineRow) {
    setPending({ kind: 'disable', engineId: engine.id });
  }

  function askSwitchPlan(planId: string) {
    if (planId === currentPlan) return;
    setPending({ kind: 'plan', planId });
  }

  async function confirmAction() {
    if (!pending) return;
    setBusy(true);
    setErr(null);
    try {
      if (pending.kind === 'plan') {
        await apiCall('/v1/admin/subscription', {
          method: 'PATCH',
          token: token ?? undefined,
          body: { plan_id: pending.planId }
        });
      } else if (pending.kind === 'enable') {
        await apiCall(`/v1/admin/engines/${pending.engineId}/enable`, {
          method: 'POST',
          token: token ?? undefined,
          body: {}
        });
      } else if (pending.kind === 'disable') {
        await apiCall(`/v1/admin/engines/${pending.engineId}/disable`, {
          method: 'POST',
          token: token ?? undefined,
          body: {}
        });
      }
      // Hard reload — the dashboard layout caches `/v1/admin/me/capabilities` once
      // on mount to drive the sidebar; only a full page load picks up the new grants.
      window.location.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
      setBusy(false);
    }
  }

  function buildDialog(): {
    title: string;
    description: React.ReactNode;
    confirmLabel: string;
    destructive: boolean;
  } {
    if (!pending) return { title: '', description: '', confirmLabel: 'Confirm', destructive: false };

    if (pending.kind === 'plan') {
      const target = PLANS.find((p) => p.id === pending.planId);
      const targetEngines = engineList.filter((e) => e.status === 'active').map((e) => e.id);
      return {
        title: `Switch to ${target?.label} plan?`,
        description: (
          <>
            <p>
              Applies the <strong>{target?.label}</strong> grant bundle and{' '}
              <strong>disables every engine outside it immediately</strong>. Routes for revoked
              engines start returning <code className="font-mono text-xs">403 ENGINE_NOT_ENTITLED</code>{' '}
              right away.
            </p>
            <p className="mt-2 text-xs">Currently active: {targetEngines.join(', ')}</p>
          </>
        ),
        confirmLabel: `Switch to ${target?.label}`,
        destructive: false
      };
    }

    if (pending.kind === 'enable') {
      const meta = engineList.find((e) => e.id === pending.engineId);
      return {
        title: `Enable ${meta?.name}?`,
        description:
          pending.depends.length > 0 ? (
            <>
              <p>
                Re-enables <strong>{meta?.name}</strong>. Dependencies that aren&apos;t active will
                turn on automatically:
              </p>
              <ul className="mt-2 list-disc pl-5 text-xs">
                {pending.depends.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>
              Re-enables <strong>{meta?.name}</strong>. Routes will start serving 200 again on the
              next request.
            </p>
          ),
        confirmLabel: 'Enable',
        destructive: false
      };
    }

    // disable
    const meta = engineList.find((e) => e.id === pending.engineId);
    const dependents = engineList
      .filter((e) => e.status === 'active' && e.depends_on.includes(pending.engineId))
      .map((e) => e.id);
    return {
      title: `Disable ${meta?.name}?`,
      description:
        dependents.length > 0 ? (
          <>
            <p>
              The following engines are still <strong>active</strong> and depend on{' '}
              {meta?.name}. The server will refuse the disable until they&apos;re turned off
              first:
            </p>
            <ul className="mt-2 list-disc pl-5 text-xs">
              {dependents.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            All <code className="font-mono text-xs">/v1/{meta?.id}/*</code> routes start
            returning <code className="font-mono text-xs">403 ENGINE_NOT_ENTITLED</code> on the
            next request, and the sidebar drops the engine&apos;s links.
          </p>
        ),
      confirmLabel: 'Disable',
      destructive: true
    };
  }

  const dlg = buildDialog();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Plug-and-play SaaS controls. Plan = preset bundle of engines; individual engine toggles
          override the plan (overrides are stored as <code className="text-xs">tenant_engine_grant</code> rows).
        </p>
      </div>

      {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Subscription</CardTitle>
          <CardDescription>
            Current plan: <span className="font-medium">{currentPlan ?? '—'}</span>{' '}
            <Badge variant="secondary" className="ml-1">
              {subscription.data?.data?.status ?? 'unknown'}
            </Badge>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PLANS.map((p) => {
              const active = p.id === currentPlan;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => askSwitchPlan(p.id)}
                  disabled={active}
                  className={`flex flex-col items-start rounded-lg border p-4 text-left transition-colors ${
                    active
                      ? 'border-primary bg-primary/5 ring-2 ring-primary'
                      : 'hover:border-primary hover:bg-accent'
                  } disabled:cursor-not-allowed`}
                >
                  <div className="mb-1 flex w-full items-center justify-between">
                    <span className="font-medium">{p.label}</span>
                    {active && <Check className="h-4 w-4 text-primary" />}
                  </div>
                  <span className="text-xs text-muted-foreground">{p.desc}</span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Engines</CardTitle>
          <CardDescription>
            Disabling returns <code className="text-xs">403 ENGINE_NOT_ENTITLED</code> on the
            engine&apos;s routes immediately. Enabling auto-cascades to dependencies.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {engineList.map((e) => {
              const isOn = e.status === 'active';
              const isAdmin = e.id === 'admin';
              return (
                <div
                  key={e.id}
                  className={`rounded-lg border p-4 ${
                    isOn ? 'border-primary/50 bg-primary/5' : 'bg-muted/30'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{e.name}</span>
                      {e.side_car && <Badge variant="muted">side-car</Badge>}
                    </div>
                    <Badge
                      variant={
                        e.status === 'active'
                          ? 'secondary'
                          : e.status === 'disabled'
                            ? 'destructive'
                            : 'outline'
                      }
                    >
                      {e.status}
                    </Badge>
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                    <div>
                      ID: <code className="font-mono">{e.id}</code>
                    </div>
                    {e.depends_on.length > 0 && (
                      <div>Depends on: {e.depends_on.join(', ')}</div>
                    )}
                    {e.default_plan && <div>Default plan: {e.default_plan}</div>}
                  </div>
                  <div className="mt-3">
                    {isAdmin ? (
                      <Button size="sm" variant="outline" disabled className="w-full">
                        always on
                      </Button>
                    ) : isOn ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        onClick={() => askDisable(e)}
                      >
                        <PowerOff className="mr-2 h-3 w-3" /> Disable
                      </Button>
                    ) : (
                      <Button size="sm" className="w-full" onClick={() => askEnable(e)}>
                        <Power className="mr-2 h-3 w-3" /> Enable
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {engineList.length === 0 && !engines.loading && (
            <p className="text-center text-sm text-muted-foreground">No engines registered.</p>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!pending}
        title={dlg.title}
        description={dlg.description}
        confirmLabel={dlg.confirmLabel}
        destructive={dlg.destructive}
        busy={busy}
        onConfirm={confirmAction}
        onCancel={() => {
          if (!busy) {
            setPending(null);
            setErr(null);
          }
        }}
      />
    </div>
  );
}
