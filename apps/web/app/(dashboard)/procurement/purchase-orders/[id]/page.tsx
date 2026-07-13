'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { ArrowLeft, CheckCircle2, Send, XCircle } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Ingredient = { id: string; sku: string; name: string };
type Supplier = { id: string; name: string };
type POLine = {
  id: string;
  ingredientId: string;
  qtyOrdered: string;
  qtyReceived: string;
  unitCost: string;
  lineTotal: string;
};
type POStatus = 'draft' | 'submitted' | 'approved' | 'partially_received' | 'fully_received' | 'cancelled';
type PODetail = {
  id: string;
  supplierId: string;
  code: string;
  status: POStatus;
  orderedAt: string;
  expectedAt: string | null;
  currency: string;
  subtotal: string;
  ppnPct: string;
  ppnAmount: string;
  total: string;
  notes: string | null;
  lines: POLine[];
  approvedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
};

export default function PurchaseOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: PODetail }>(token ? `/v1/procurement/purchase-orders/${id}` : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);
  const suppliers = useApi<{ data: Supplier[] }>(token ? '/v1/procurement/suppliers' : null);

  const [busy, setBusy] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  async function call(action: 'submit' | 'approve' | 'cancel') {
    setBusy(action);
    setErr(null);
    try {
      await apiCall(`/v1/procurement/purchase-orders/${id}/${action}`, {
        method: 'POST',
        token: token ?? undefined,
        body: action === 'cancel' ? { reason: cancelReason || undefined } : {}
      });
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setBusy(null);
    }
  }

  const po = detail.data?.data;
  if (!po) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {detail.loading ? 'Loading…' : 'Purchase order not found'}
      </div>
    );
  }

  const supplier = (suppliers.data?.data ?? []).find((s) => s.id === po.supplierId);
  const ingById = new Map((ingredients.data?.data ?? []).map((i) => [i.id, i]));

  const canSubmit = po.status === 'draft';
  const canApprove = po.status === 'draft' || po.status === 'submitted';
  const canCancel = !['fully_received', 'cancelled', 'partially_received'].includes(po.status);
  const canReceive = po.status === 'approved' || po.status === 'partially_received';

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/procurement/purchase-orders"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> All POs
        </Link>
        <h1 className="font-mono text-2xl font-semibold tracking-tight">
          {po.code} <Badge variant="secondary" className="ml-2">{po.status}</Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          Supplier: <strong>{supplier?.name ?? po.supplierId.slice(-8)}</strong> · ordered{' '}
          {new Date(po.orderedAt).toLocaleString('id-ID')}
          {po.expectedAt && ` · expected ${new Date(po.expectedAt).toLocaleDateString('id-ID')}`}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Lines</CardTitle>
            <CardDescription>3-way matching tracked per line (ordered vs received).</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ingredient</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Line total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {po.lines.map((l) => {
                  const ing = ingById.get(l.ingredientId);
                  const recv = Number(l.qtyReceived);
                  const ord = Number(l.qtyOrdered);
                  const full = recv + 0.0001 >= ord;
                  return (
                    <TableRow key={l.id}>
                      <TableCell>
                        <div className="font-medium">{ing?.name ?? l.ingredientId.slice(-8)}</div>
                        <div className="font-mono text-xs text-muted-foreground">{ing?.sku ?? '—'}</div>
                      </TableCell>
                      <TableCell className="text-right font-mono">{ord}</TableCell>
                      <TableCell className="text-right">
                        <span className={`font-mono ${full ? 'text-green-600' : recv > 0 ? 'text-amber-600' : ''}`}>
                          {recv} / {ord}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono">{formatIdr(l.unitCost)}</TableCell>
                      <TableCell className="text-right font-mono font-medium">{formatIdr(l.lineTotal)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Totals</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Subtotal" value={formatIdr(po.subtotal)} />
            <Row label={`PPN (${Number(po.ppnPct).toFixed(1)}%)`} value={formatIdr(po.ppnAmount)} />
            <Row label="Total" value={formatIdr(po.total)} bold />
            {po.notes && (
              <div className="border-t pt-3 text-xs text-muted-foreground">
                <div className="mb-1 uppercase tracking-wide">Notes</div>
                {po.notes}
              </div>
            )}
            {po.cancelReason && (
              <div className="border-t pt-3 text-xs text-destructive">
                <div className="mb-1 uppercase tracking-wide">Cancel reason</div>
                {po.cancelReason}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Actions</CardTitle>
          <CardDescription>State machine: draft → submitted → approved → receiving → fully_received.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {canSubmit && (
              <Button variant="outline" onClick={() => call('submit')} disabled={!!busy}>
                <Send className="mr-2 h-4 w-4" /> Submit
              </Button>
            )}
            {canApprove && (
              <Button onClick={() => call('approve')} disabled={!!busy}>
                <CheckCircle2 className="mr-2 h-4 w-4" /> Approve
              </Button>
            )}
            {canReceive && (
              <Link href={`/inventory/goods-receipts`}>
                <Button variant="outline">Receive at /inventory/goods-receipts →</Button>
              </Link>
            )}
            {canCancel && (
              <div className="ml-auto flex items-center gap-2">
                <Input
                  placeholder="Cancel reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="h-8 w-48"
                />
                <Button variant="outline" onClick={() => call('cancel')} disabled={!!busy}>
                  <XCircle className="mr-2 h-4 w-4" /> Cancel
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={bold ? 'font-medium' : 'text-muted-foreground'}>{label}</span>
      <span className={bold ? 'text-base font-semibold' : ''}>{value}</span>
    </div>
  );
}
