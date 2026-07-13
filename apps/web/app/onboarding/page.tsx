'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { apiCall, ApiCallError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const PLANS = [
  { id: 'starter', label: 'Starter', engines: 'admin · master · pos' },
  { id: 'pro', label: 'Pro', engines: '+ inventory · finance · crm' },
  { id: 'enterprise', label: 'Enterprise', engines: 'everything' }
] as const;

type PlanId = (typeof PLANS)[number]['id'];

export default function OnboardingPage() {
  const { token, loading, meta, logout } = useAuth();
  const router = useRouter();
  const [name, setName] = useState('');
  const [plan, setPlan] = useState<PlanId>('pro');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<ApiCallError | null>(null);

  useEffect(() => {
    if (!loading && !token) router.replace('/login');
  }, [loading, token, router]);

  // Bootstrap requires the OWNER role. We can't see the JWT roles directly —
  // but `meta.role` is what the user picked at login (the JWT role hint).
  const isOwner = meta?.role === 'OWNER';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/admin/tenants', {
        method: 'POST',
        body: { name: name.trim(), plan },
        token: token ?? undefined
      });
      router.replace('/');
    } catch (caught) {
      setErr(caught as ApiCallError);
    } finally {
      setSubmitting(false);
    }
  }

  function logoutAndStartOver() {
    logout();
    router.replace('/login');
  }

  if (loading || !token) return null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Set up your tenant</CardTitle>
          <CardDescription>
            Welcome, {meta?.display_name}. This page creates a brand-new tenant. If you meant to
            join an existing one,{' '}
            <button
              type="button"
              onClick={logoutAndStartOver}
              className="underline underline-offset-2 hover:text-foreground"
            >
              log out and paste its tenant id
            </button>
            .
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!isOwner && (
            <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
              <TriangleAlert className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
              <div>
                <p className="font-medium">You picked role <code className="font-mono">{meta?.role}</code> at login.</p>
                <p className="mt-1 text-xs text-amber-900">
                  Only <code className="font-mono">OWNER</code> can bootstrap a new tenant — every
                  other role will get <code className="font-mono">FORBIDDEN: tenant.write</code>{' '}
                  when you submit. If you&apos;re an existing KASIR/ADMIN/etc on another tenant,
                  you actually want to{' '}
                  <button
                    type="button"
                    onClick={logoutAndStartOver}
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    log back in with the existing tenant id
                  </button>
                  .
                </p>
              </div>
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name">Business name</Label>
              <Input
                id="name"
                placeholder="e.g. Warung Kopi Senopati"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label>Plan</Label>
              <div className="grid gap-2">
                {PLANS.map((p) => (
                  <label
                    key={p.id}
                    className={`flex cursor-pointer items-center justify-between rounded-md border p-3 text-sm ${
                      plan === p.id ? 'border-primary bg-primary/5' : ''
                    }`}
                  >
                    <div>
                      <div className="font-medium">{p.label}</div>
                      <div className="text-xs text-muted-foreground">{p.engines}</div>
                    </div>
                    <input
                      type="radio"
                      name="plan"
                      value={p.id}
                      checked={plan === p.id}
                      onChange={() => setPlan(p.id)}
                      className="h-4 w-4"
                    />
                  </label>
                ))}
              </div>
            </div>

            {err && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <p className="font-medium">
                  {err.code ?? 'ERROR'}: {err.message}
                </p>
                {err.code === 'FORBIDDEN' && (
                  <p className="mt-2 text-xs">
                    The bootstrap path requires the <code className="font-mono">tenant.write</code>{' '}
                    permission, which only the OWNER role has.{' '}
                    <button
                      type="button"
                      onClick={logoutAndStartOver}
                      className="underline underline-offset-2"
                    >
                      Log out and sign in as OWNER
                    </button>
                    .
                  </p>
                )}
                {err.code === 'VALIDATION' && err.message.includes('already exists') && (
                  <p className="mt-2 text-xs">
                    A tenant with this id already exists.{' '}
                    <button
                      type="button"
                      onClick={logoutAndStartOver}
                      className="underline underline-offset-2"
                    >
                      Log out and join the existing tenant
                    </button>{' '}
                    by pasting its tenant id and your <code className="font-mono">external_id</code>.
                  </p>
                )}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Creating…' : 'Create tenant'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
