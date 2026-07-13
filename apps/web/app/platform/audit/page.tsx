'use client';

import { useMemo, useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

type AuditRow = {
  id: string;
  actorUserId: string;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
};

export default function PlatformAuditPage() {
  const { token } = useAuth();
  const [action, setAction] = useState('');
  const [targetId, setTargetId] = useState('');
  const search = useMemo(
    () => ({
      action: action.trim() || undefined,
      target_id: targetId.trim() || undefined,
      limit: '200'
    }),
    [action, targetId]
  );
  const list = useApi<{ data: AuditRow[] }>(token ? '/v1/platform/audit' : null, { search });

  const rows = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          Append-only record of every platform action. Filter by action or target.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filter</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="a-action">Action</Label>
              <Input
                id="a-action"
                value={action}
                onChange={(e) => setAction(e.target.value)}
                placeholder="e.g. platform.tenant.suspend"
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="a-target">Target id</Label>
              <Input
                id="a-target"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                placeholder="tenant id or auth_user id"
                className="font-mono"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{rows.length} event(s)</CardTitle>
          <CardDescription>Most recent first. Limit 200.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Metadata</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-[11px]">
                    {new Date(r.createdAt).toISOString().slice(0, 19).replace('T', ' ')}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div>{r.actorEmail ?? '—'}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {r.actorUserId.slice(0, 10)}…
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {r.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[11px]">
                    {r.targetType && <span className="text-muted-foreground">{r.targetType}:</span>}
                    {' '}
                    {r.targetId ?? '—'}
                  </TableCell>
                  <TableCell className="font-mono text-[10px] text-muted-foreground">
                    {r.metadata ? JSON.stringify(r.metadata) : '—'}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No events match.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
