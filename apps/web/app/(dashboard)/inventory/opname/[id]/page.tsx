'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type SessionLine = {
  id: string;
  ingredientId: string;
  qtySystem: string;
  qtyCounted: string | null;
  variance: string | null;
  unitCost: string;
};
type SessionDetail = {
  id: string;
  warehouseId: string;
  status: string;
  varianceValue: string;
  openedAt: string;
  committedAt: string | null;
  journalId: string | null;
  lines: SessionLine[];
};
type Ingredient = { id: string; sku: string; name: string };

export default function OpnameDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: SessionDetail }>(token ? `/v1/inventory/opname/sessions/${id}` : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);

  const [counts, setCounts] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Seed local counts from server values once.
  useEffect(() => {
    const lines = detail.data?.data?.lines;
    if (!lines) return;
    setCounts((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const seed: Record<string, string> = {};
      for (const l of lines) if (l.qtyCounted !== null) seed[l.ingredientId] = l.qtyCounted;
      return seed;
    });
  }, [detail.data]);

  const session = detail.data?.data;
  const ingById = new Map((ingredients.data?.data ?? []).map((i) => [i.id, i]));
  const editable = session?.status === 'open' || session?.status === 'counting';

  async function onSaveCounts() {
    if (!session) return;
    const counted = Object.entries(counts).filter(([, v]) => v !== '' && Number(v) >= 0);
    if (counted.length === 0) {
      setErr('Enter at least one count');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/inventory/opname/sessions/${session.id}/counts`, {
        method: 'POST',
        token: token ?? undefined,
        body: { counts: counted.map(([ingredient_id, qty_counted]) => ({ ingredient_id, qty_counted })) }
      });
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onCommit() {
    if (!session) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/inventory/opname/sessions/${session.id}/commit`, {
        method: 'POST',
        token: token ?? undefined,
        body: {}
      });
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onCancel() {
    if (!session) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/inventory/opname/sessions/${session.id}/cancel`, {
        method: 'POST',
        token: token ?? undefined,
        body: {}
      });
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  if (!session) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {detail.loading ? 'Loading…' : 'Session not found'}
      </div>
    );
  }

  // Live preview of variances + total variance value.
  let previewVariance = 0;
  let countedLines = 0;
  for (const l of session.lines) {
    const c = counts[l.ingredientId];
    if (c === undefined || c === '') continue;
    const v = Number(c) - Number(l.qtySystem);
    previewVariance += v * Number(l.unitCost);
    countedLines += 1;
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/inventory/opname"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> All sessions
        </Link>
        <h1 className="font-mono text-2xl font-semibold tracking-tight">
          {session.id.slice(-10)}{' '}
          <Badge
            variant={
              session.status === 'open' || session.status === 'counting' ? 'default' : 'secondary'
            }
            className="ml-2"
          >
            {session.status}
          </Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          Opened {new Date(session.openedAt).toLocaleString('id-ID')}
          {session.committedAt && ` · committed ${new Date(session.committedAt).toLocaleString('id-ID')}`}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Count sheet</CardTitle>
          <CardDescription>
            {editable
              ? 'Enter the physical count for each ingredient. Variance = counted − system × WAC.'
              : 'Read-only snapshot of the committed session.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="text-right">System qty</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Counted</TableHead>
                <TableHead className="text-right">Variance</TableHead>
                <TableHead className="text-right">Variance value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {session.lines.map((l) => {
                const ing = ingById.get(l.ingredientId);
                const localCount = counts[l.ingredientId] ?? '';
                const counted = localCount !== '' ? Number(localCount) : null;
                const v = counted !== null ? counted - Number(l.qtySystem) : null;
                const vv = v !== null ? v * Number(l.unitCost) : null;
                return (
                  <TableRow key={l.id}>
                    <TableCell className="font-mono text-xs">{ing?.sku ?? '—'}</TableCell>
                    <TableCell>{ing?.name ?? l.ingredientId}</TableCell>
                    <TableCell className="text-right font-mono">{Number(l.qtySystem)}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(l.unitCost)}</TableCell>
                    <TableCell className="text-right">
                      {editable ? (
                        <Input
                          inputMode="decimal"
                          value={localCount}
                          onChange={(e) =>
                            setCounts((prev) => ({ ...prev, [l.ingredientId]: e.target.value }))
                          }
                          className="ml-auto w-24 text-right"
                        />
                      ) : (
                        <span className="font-mono">{l.qtyCounted ?? '—'}</span>
                      )}
                    </TableCell>
                    <TableCell
                      className={`text-right font-mono ${
                        v === null || v === 0 ? '' : v > 0 ? 'text-green-600' : 'text-destructive'
                      }`}
                    >
                      {v === null ? '—' : v > 0 ? `+${v}` : v}
                    </TableCell>
                    <TableCell
                      className={`text-right font-mono ${
                        vv === null || Math.abs(vv) < 0.5 ? '' : vv > 0 ? 'text-green-600' : 'text-destructive'
                      }`}
                    >
                      {vv === null ? '—' : formatIdr(vv)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          {editable && (
            <div className="mt-4 grid gap-3 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-2">
              <div>
                <div className="text-xs text-muted-foreground">Lines counted</div>
                <div className="font-mono font-semibold">
                  {countedLines} / {session.lines.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Total variance value (preview)</div>
                <div
                  className={`font-mono font-semibold ${
                    Math.abs(previewVariance) < 0.5
                      ? ''
                      : previewVariance > 0
                        ? 'text-green-600'
                        : 'text-destructive'
                  }`}
                >
                  {formatIdr(previewVariance)}
                </div>
              </div>
            </div>
          )}

          {!editable && (
            <div className="mt-4 rounded-md border bg-muted/30 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Final variance value</span>
                <span className="font-mono font-semibold">{formatIdr(session.varianceValue)}</span>
              </div>
              {session.journalId && (
                <div className="mt-1 flex justify-between text-xs">
                  <span className="text-muted-foreground">Adjustment journal</span>
                  <Link href="/finance/journals" className="font-mono hover:underline">
                    {session.journalId.slice(-8)}
                  </Link>
                </div>
              )}
            </div>
          )}

          {err && <p className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

          {editable && (
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={onCancel} disabled={submitting}>
                Cancel session
              </Button>
              <Button variant="outline" onClick={onSaveCounts} disabled={submitting}>
                {submitting ? '…' : 'Save counts'}
              </Button>
              <Button onClick={onCommit} disabled={submitting}>
                {submitting ? 'Committing…' : 'Commit'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
