'use client';

import { use, useState } from 'react';
import { ArrowLeft, KeyRound, Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { apiCall, ApiCallError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Member = {
  user_id: string;
  external_id: string;
  email: string | null;
  display_name: string | null;
  status: string;
  roles: string[];
  last_login_at: string | null;
};
type TenantDetail = {
  tenant_id: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  plan_id: string | null;
  created_at: string;
  suspended_at: string | null;
  suspended_by: string | null;
  suspend_reason: string | null;
  member_count: number;
  members: Member[];
};

export default function PlatformTenantDetailPage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: TenantDetail }>(token ? `/v1/platform/tenants/${id}` : null);

  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [resetLink, setResetLink] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const t = detail.data?.data;

  async function onSuspend() {
    if (!t) return;
    const text = reason.trim() || prompt('Reason for suspension (visible to tenant):')?.trim();
    if (!text) return;
    setBusy(true);
    setBanner(null);
    try {
      await apiCall(`/v1/platform/tenants/${id}/suspend`, {
        method: 'POST',
        token: token ?? undefined,
        body: { reason: text }
      });
      setBanner({ kind: 'ok', text: `Suspended (${text})` });
      detail.reload();
      setReason('');
    } catch (caught) {
      setBanner({ kind: 'err', text: (caught as ApiCallError).message });
    } finally {
      setBusy(false);
    }
  }
  async function onResume() {
    setBusy(true);
    setBanner(null);
    try {
      await apiCall(`/v1/platform/tenants/${id}/resume`, {
        method: 'POST',
        token: token ?? undefined
      });
      setBanner({ kind: 'ok', text: 'Tenant resumed.' });
      detail.reload();
    } catch (caught) {
      setBanner({ kind: 'err', text: (caught as ApiCallError).message });
    } finally {
      setBusy(false);
    }
  }
  async function onResetPassword(member: Member) {
    if (!confirm(`Mint a one-hour reset link for ${member.email ?? member.external_id}?`)) return;
    setBanner(null);
    setResetLink(null);
    try {
      const res = await apiCall<{ data: { reset_url: string; email: string } }>(
        `/v1/platform/users/${member.external_id}/reset-password`,
        { method: 'POST', token: token ?? undefined }
      );
      setResetLink(res.data.reset_url);
    } catch (caught) {
      setBanner({ kind: 'err', text: (caught as ApiCallError).message });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/platform/tenants"
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All tenants
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{t?.name ?? '…'}</h1>
        <p className="font-mono text-xs text-muted-foreground">{id}</p>
      </div>

      {banner && (
        <p
          className={`rounded-md p-2 text-sm ${
            banner.kind === 'ok' ? 'bg-secondary' : 'bg-destructive/10 text-destructive'
          }`}
        >
          {banner.text}
        </p>
      )}
      {resetLink && (
        <div className="rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
          <div className="mb-1 font-medium">Reset link (expires in 1 hour)</div>
          <code className="block break-all font-mono text-xs">{resetLink}</code>
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(resetLink)}
            className="mt-2 text-xs text-muted-foreground hover:text-foreground"
          >
            Copy
          </button>
        </div>
      )}

      {t && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-xs uppercase text-muted-foreground">Status</CardTitle>
                {t.suspended_at && (
                  <CardDescription>
                    since {t.suspended_at.slice(0, 10)}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent>
                <Badge
                  variant={
                    t.status === 'active'
                      ? 'secondary'
                      : t.status === 'suspended'
                        ? 'destructive'
                        : 'outline'
                  }
                  className="text-base"
                >
                  {t.status}
                </Badge>
                {t.suspend_reason && (
                  <p className="mt-2 text-xs text-muted-foreground">{t.suspend_reason}</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-xs uppercase text-muted-foreground">Plan</CardTitle>
                <CardDescription>billing plan id</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-lg">{t.plan_id ?? '—'}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-xs uppercase text-muted-foreground">Members</CardTitle>
                <CardDescription>active tenant users</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-3xl font-semibold">{t.member_count}</div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Actions</CardTitle>
              <CardDescription>
                Every action is recorded in the platform audit log.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {t.status === 'active' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Reason (e.g. payment overdue)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="flex h-9 w-64 rounded-md border border-input bg-background px-3 text-sm"
                  />
                  <Button onClick={onSuspend} disabled={busy} variant="destructive">
                    <Pause className="mr-1.5 h-3.5 w-3.5" />
                    Suspend
                  </Button>
                </div>
              )}
              {t.status !== 'active' && (
                <Button onClick={onResume} disabled={busy}>
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  Resume
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Members ({t.members.length})</CardTitle>
              <CardDescription>
                Reset a member&apos;s password to mint a one-hour link they can use to set a new one.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Display name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last login</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {t.members.map((m) => (
                    <TableRow key={m.user_id}>
                      <TableCell className="font-medium">{m.display_name ?? '—'}</TableCell>
                      <TableCell className="text-xs">{m.email ?? '—'}</TableCell>
                      <TableCell className="space-x-1">
                        {m.roles.map((r) => (
                          <Badge key={r} variant="secondary" className="font-mono text-[10px]">
                            {r}
                          </Badge>
                        ))}
                      </TableCell>
                      <TableCell>
                        <Badge variant={m.status === 'active' ? 'secondary' : 'destructive'}>
                          {m.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">
                        {m.last_login_at ? m.last_login_at.slice(0, 10) : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        {m.email && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onResetPassword(m)}
                            title="Mint password reset link"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
