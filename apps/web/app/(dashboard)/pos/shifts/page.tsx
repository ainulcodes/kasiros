'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Outlet = { id: string; code: string; name: string };
type Shift = {
  id: string;
  outletId: string;
  userId: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  openingFloat: string;
  cashCounted: string | null;
  variance: string | null;
};

export default function ShiftsPage() {
  const { token } = useAuth();
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const shifts = useApi<{ data: Shift[] }>(token ? '/v1/pos/shifts' : null);

  const [outletId, setOutletId] = useState('');
  const [openingFloat, setOpeningFloat] = useState('100000');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onOpen(e: FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/pos/shifts:open', {
        method: 'POST',
        token: token ?? undefined,
        body: { outlet_id: outletId, opening_float: openingFloat || '0' }
      });
      shifts.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onClose(shiftId: string) {
    setErr(null);
    try {
      await apiCall(`/v1/pos/shifts/${shiftId}/close`, {
        method: 'POST',
        token: token ?? undefined,
        body: {}
      });
      shifts.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    }
  }

  const outletList = outlets.data?.data ?? [];
  const shiftList = shifts.data?.data ?? [];
  const outletById = new Map(outletList.map((o) => [o.id, o]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Shifts</h1>
        <p className="text-sm text-muted-foreground">
          A shift is the cash-handling envelope for one cashier at one outlet. POS
          transactions must run inside an open shift.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open a new shift</CardTitle>
          <CardDescription>Records the opening cash float for end-of-day reconciliation.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onOpen} className="grid gap-3 sm:grid-cols-[1fr_180px_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="s-outlet">Outlet</Label>
              <select
                id="s-outlet"
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select outlet…</option>
                {outletList.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} — {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-float">Opening float (IDR)</Label>
              <Input
                id="s-float"
                inputMode="numeric"
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting || outletList.length === 0}>
                {submitting ? 'Opening…' : 'Open shift'}
              </Button>
            </div>
            {err && (
              <p className="col-span-full rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {err}
              </p>
            )}
          </form>
          {outletList.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              You need at least one outlet first — go to <span className="font-medium">Outlets</span>.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent shifts</CardTitle>
          <CardDescription>{shiftList.length} total</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Outlet</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead className="text-right">Opening float</TableHead>
                <TableHead className="text-right">Variance</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shiftList.map((s) => {
                const outlet = outletById.get(s.outletId);
                return (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={`/pos/shifts/${s.id}`} className="hover:underline">
                        <div className="font-medium">{outlet?.code ?? s.outletId}</div>
                        <div className="text-xs text-muted-foreground">{outlet?.name ?? '—'}</div>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.status === 'open' ? 'default' : 'secondary'}>{s.status}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(s.openedAt).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right">{formatIdr(s.openingFloat)}</TableCell>
                    <TableCell className="text-right">
                      {s.variance ? formatIdr(s.variance) : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      {s.status === 'open' && (
                        <Button size="sm" variant="outline" onClick={() => onClose(s.id)}>
                          Close
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {shiftList.length === 0 && !shifts.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No shifts yet.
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
