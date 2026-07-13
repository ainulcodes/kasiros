'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Warehouse = { id: string; code: string; name: string };
type Session = {
  id: string;
  warehouseId: string;
  status: string;
  varianceValue: string;
  journalId: string | null;
  openedAt: string;
  committedAt: string | null;
};

export default function OpnameListPage() {
  const { token } = useAuth();
  const list = useApi<{ data: Session[] }>(token ? '/v1/inventory/opname/sessions' : null);
  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);

  const [warehouseId, setWarehouseId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onOpen() {
    if (!warehouseId) return;
    setSubmitting(true);
    setErr(null);
    try {
      const res = await apiCall<{ data: { id: string } }>('/v1/inventory/opname/sessions', {
        method: 'POST',
        token: token ?? undefined,
        body: { warehouse_id: warehouseId }
      });
      list.reload();
      // Navigate to the new session.
      window.location.href = `/inventory/opname/${res.data.id}`;
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const sessions = list.data?.data ?? [];
  const whById = new Map((warehouses.data?.data ?? []).map((w) => [w.id, w]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Stock Opname</h1>
        <p className="text-sm text-muted-foreground">
          Physical-count reconciliation. Opening a session snapshots system on-hand per ingredient;
          committing posts adj_plus / adj_minus movements + a Selisih Persediaan journal.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open a new session</CardTitle>
          <CardDescription>Snapshots the warehouse's current on-hand for counting.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <div className="space-y-1.5">
              <Label htmlFor="o-wh">Warehouse</Label>
              <select
                id="o-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select warehouse…</option>
                {(warehouses.data?.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <Button onClick={onOpen} disabled={!warehouseId || submitting} className="w-full">
                {submitting ? 'Opening…' : 'Open session'}
              </Button>
            </div>
          </div>
          {err && <p className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Sessions</CardTitle>
          <CardDescription>{sessions.length} total</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead className="text-right">Variance value</TableHead>
                <TableHead>Journal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((s) => {
                const wh = whById.get(s.warehouseId);
                return (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={`/inventory/opname/${s.id}`} className="font-mono text-xs hover:underline">
                        {s.id.slice(-10)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{wh?.code ?? s.warehouseId}</div>
                      <div className="text-xs text-muted-foreground">{wh?.name ?? '—'}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.status === 'open' || s.status === 'counting' ? 'default' : 'secondary'}>
                        {s.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(s.openedAt).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatIdr(s.varianceValue)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {s.journalId ? s.journalId.slice(-8) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
              {sessions.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No sessions yet.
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
