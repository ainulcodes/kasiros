'use client';

import { useState } from 'react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Period = {
  id: string;
  year: number;
  month: number;
  status: string;
  startsAt: string;
  endsAt: string;
  closedAt: string | null;
};

export default function PeriodsPage() {
  const { token } = useAuth();
  const periods = useApi<{ data: Period[] }>(token ? '/v1/finance/fiscal-periods' : null);

  const [closing, setClosing] = useState<string | null>(null);
  const [confirmPeriod, setConfirmPeriod] = useState<Period | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function onClose(p: Period) {
    setClosing(p.id);
    setErr(null);
    try {
      await apiCall(`/v1/finance/periods/${p.id}/close`, {
        method: 'POST',
        token: token ?? undefined,
        body: {}
      });
      setConfirmPeriod(null);
      periods.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setClosing(null);
    }
  }

  const list = periods.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Fiscal Periods</h1>
        <p className="text-sm text-muted-foreground">
          Each month is a fiscal period. Closing a period posts a balanced closing journal to Laba Ditahan
          and locks the period — no further journals may post into it.
        </p>
      </div>

      {confirmPeriod && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Close period {confirmPeriod.year}-{String(confirmPeriod.month).padStart(2, '0')}?
            </CardTitle>
            <CardDescription>
              This zeros revenue/expense accounts for the period and absorbs net income into Laba
              Ditahan (3-2000). After close, every journal-posting endpoint (POS commit, refund, void,
              GRN, opname, manual) will refuse posts dated within this period.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmPeriod(null)} disabled={!!closing}>
                Cancel
              </Button>
              <Button onClick={() => onClose(confirmPeriod)} disabled={!!closing}>
                {closing === confirmPeriod.id ? 'Closing…' : 'Confirm close'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Periods</CardTitle>
          <CardDescription>
            {list.length} {list.length === 1 ? 'period' : 'periods'} — most recent first
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Year-Month</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Starts</TableHead>
                <TableHead>Ends</TableHead>
                <TableHead>Closed</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono">
                    {p.year}-{String(p.month).padStart(2, '0')}
                  </TableCell>
                  <TableCell>
                    <Badge variant={p.status === 'open' ? 'default' : 'secondary'}>{p.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(p.startsAt).toLocaleDateString('id-ID')}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(p.endsAt).toLocaleDateString('id-ID')}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.closedAt ? new Date(p.closedAt).toLocaleString('id-ID') : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.status === 'open' && (
                      <Button size="sm" variant="outline" onClick={() => setConfirmPeriod(p)}>
                        Close…
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {list.length === 0 && !periods.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No periods yet — they appear automatically when journals post.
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
