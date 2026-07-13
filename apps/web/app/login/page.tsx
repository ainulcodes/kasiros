'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AuthMeta, useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErr(null);
    try {
      await login(email.trim(), password, tenantId.trim() || undefined);
      // Two mutually-exclusive identity layers:
      //   platform identity (no tenants)  → /platform
      //   tenant identity, multiple       → picker
      //   tenant identity, single         → /
      const cached = localStorage.getItem('kasir.user');
      const meta = cached ? (JSON.parse(cached) as AuthMeta) : null;
      if (!meta) {
        router.replace('/');
        return;
      }
      if (meta.tenants.length === 0 && meta.platform_roles.length > 0) {
        router.replace('/platform');
      } else if (meta.tenants.length > 1 && !tenantId.trim()) {
        router.replace('/auth/select-tenant');
      } else {
        router.replace('/');
      }
    } catch (caught) {
      setErr(caught instanceof Error ? caught.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Sign in to KasirOS</CardTitle>
          <CardDescription>
            Email + password. Tokens are minted by the server.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="l-email">Email</Label>
              <Input
                id="l-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="l-pw">Password</Label>
              <Input
                id="l-pw"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <details className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer font-medium text-foreground">
                Multi-tenant: pick a specific tenant
              </summary>
              <div className="mt-2 space-y-1.5">
                <Label htmlFor="l-tid">Tenant ID (optional)</Label>
                <Input
                  id="l-tid"
                  placeholder="Leave blank for first / only tenant"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className="font-mono text-xs"
                />
                <p>
                  Most users belong to one tenant. If you've been invited to several, paste the
                  tenant id you want to act in.
                </p>
              </div>
            </details>

            {err && (
              <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>

            <div className="flex items-center justify-between pt-2 text-xs">
              <Link
                href="/auth/forgot-password"
                className="text-muted-foreground hover:text-foreground"
              >
                Forgot password?
              </Link>
              <Link
                href="/signup"
                className="text-muted-foreground hover:text-foreground"
              >
                Create account →
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
