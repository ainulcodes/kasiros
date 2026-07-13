'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { ArrowLeft, Ban, Undo2 } from 'lucide-react';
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

type Item = {
  id: string;
  productId: string;
  sku: string;
  name: string;
  qty: string;
  unitPrice: string;
  lineTotal: string;
  taxAmount: string;
  status: string;
};
type Payment = {
  id: string;
  method: string;
  amount: string;
  reference: string | null;
  status: string;
};
type RefundItem = {
  id: string;
  transactionItemId: string;
  qty: string;
  amount: string;
  returnToStock: boolean;
};
type Refund = {
  id: string;
  totalAmount: string;
  reason: string | null;
  returnToStock: boolean;
  createdAt: string;
  items: RefundItem[];
};
type Tx = {
  id: string;
  outletId: string;
  customerId: string | null;
  sessionId: string | null;
  receiptNumber: string;
  status: string;
  grandTotal: string;
  taxTotal: string;
  subtotal: string;
  serviceCharge: string;
  discountTotal: string;
  paidTotal: string;
  changeDue: string;
  paidAt: string | null;
  items: Item[];
  payments: Payment[];
  refunds: Refund[];
};
type AttachedCustomer = { id: string; name: string; npwp: string | null; isPkp: boolean };
type Warehouse = { id: string; code: string; name: string; outletId: string };

export default function TxDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: Tx }>(token ? `/v1/pos/transactions/${id}` : null);
  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);
  const customerId = detail.data?.data?.customerId ?? null;
  const customer = useApi<{ data: AttachedCustomer }>(
    token && customerId ? `/v1/master/customers/${customerId}` : null
  );

  const [refundOpen, setRefundOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [returnToStock, setReturnToStock] = useState(false);
  const [refundQty, setRefundQty] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const tx = detail.data?.data;
  if (!tx) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {detail.loading ? 'Loading…' : 'Transaction not found'}
      </div>
    );
  }

  // Compute refundable qty per item (original − already refunded)
  const alreadyRefunded = new Map<string, number>();
  for (const r of tx.refunds) {
    for (const ri of r.items) {
      alreadyRefunded.set(
        ri.transactionItemId,
        (alreadyRefunded.get(ri.transactionItemId) ?? 0) + Number(ri.qty)
      );
    }
  }
  const itemsWithCap = tx.items.map((i) => ({
    ...i,
    refundedQty: alreadyRefunded.get(i.id) ?? 0,
    refundableQty: Number(i.qty) - (alreadyRefunded.get(i.id) ?? 0)
  }));

  const refundLines = itemsWithCap
    .filter((i) => Number(refundQty[i.id] ?? '0') > 0)
    .map((i) => ({
      transaction_item_id: i.id,
      qty: refundQty[i.id],
      return_to_stock: returnToStock
    }));

  const computedRefundTotal = refundLines.reduce((sum, l) => {
    const orig = itemsWithCap.find((it) => it.id === l.transaction_item_id);
    if (!orig) return sum;
    const ratio = Number(l.qty) / Number(orig.qty);
    return sum + Number(orig.lineTotal) * ratio;
  }, 0);

  const canRefund =
    (tx.status === 'paid' || tx.status === 'partial_refunded') &&
    itemsWithCap.some((i) => i.refundableQty > 0);
  // Void is for "this sale never happened" (cashier mistake, abandoned order).
  // Backend refuses void on closed/refunded/partial_refunded.
  const canVoid = tx.status === 'paid' || tx.status === 'open';

  async function onVoid() {
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/pos/transactions/${id}/void`, {
        method: 'POST',
        token: token ?? undefined,
        body: { reason: voidReason || undefined }
      });
      setVoidOpen(false);
      setVoidReason('');
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onRefund() {
    if (refundLines.length === 0) {
      setErr('Set qty on at least one line');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/pos/transactions/${id}/refund`, {
        method: 'POST',
        token: token ?? undefined,
        body: {
          items: refundLines,
          reason: reason || undefined,
          warehouse_id: returnToStock && warehouseId ? warehouseId : undefined
        }
      });
      setRefundOpen(false);
      setReason('');
      setReturnToStock(false);
      setWarehouseId('');
      setRefundQty({});
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <Link
            href="/pos/transactions"
            className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" /> All transactions
          </Link>
          <h1 className="font-mono text-2xl font-semibold tracking-tight">{tx.receiptNumber}</h1>
          <p className="text-sm text-muted-foreground">
            <Badge variant={tx.status === 'paid' ? 'secondary' : 'outline'} className="mr-2">
              {tx.status}
            </Badge>
            {tx.paidAt ? new Date(tx.paidAt).toLocaleString('id-ID') : '—'}
          </p>
        </div>
        <div className="flex gap-2">
          {canRefund && !refundOpen && (
            <Button onClick={() => setRefundOpen(true)}>
              <Undo2 className="mr-2 h-4 w-4" /> Refund
            </Button>
          )}
          {canVoid && !voidOpen && (
            <Button variant="outline" onClick={() => setVoidOpen(true)}>
              <Ban className="mr-2 h-4 w-4" /> Void
            </Button>
          )}
        </div>
      </div>

      {voidOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Void this transaction</CardTitle>
            <CardDescription>
              Reverses the auto-journal, restores any stock consumed, and cancels open KDS tickets.
              Use this for cashier mistakes or abandoned orders. For returns of paid goods, use{' '}
              <strong>Refund</strong> instead.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="v-reason">Reason</Label>
              <Input
                id="v-reason"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Wrong item rung up"
              />
            </div>
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setVoidOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={onVoid} disabled={submitting}>
                {submitting ? 'Voiding…' : 'Confirm void'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {refundOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Issue refund</CardTitle>
            <CardDescription>
              Set qty per line. Posts a reversing journal{' '}
              <code className="text-xs">Dr 4-1400 Refund Penjualan + Dr 2-1100 PPN; Cr 1-1000 Kas</code>
              {' '}in the same transaction.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Qty sold</TableHead>
                  <TableHead className="text-right">Already refunded</TableHead>
                  <TableHead className="text-right">Refundable</TableHead>
                  <TableHead className="w-32 text-right">Refund qty</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itemsWithCap.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <div className="font-medium">{i.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{i.sku}</div>
                    </TableCell>
                    <TableCell className="text-right">{Number(i.qty)}</TableCell>
                    <TableCell className="text-right">{i.refundedQty}</TableCell>
                    <TableCell className="text-right font-medium">{i.refundableQty}</TableCell>
                    <TableCell className="text-right">
                      <Input
                        inputMode="decimal"
                        value={refundQty[i.id] ?? ''}
                        disabled={i.refundableQty <= 0}
                        onChange={(e) =>
                          setRefundQty((prev) => ({ ...prev, [i.id]: e.target.value }))
                        }
                        className="w-24"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="r-reason">Reason</Label>
                <Input
                  id="r-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Customer returned item"
                />
              </div>
              <div className="flex items-end">
                <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={returnToStock}
                    onChange={(e) => setReturnToStock(e.target.checked)}
                    className="h-4 w-4"
                  />
                  Return to stock
                </label>
              </div>
              {returnToStock && (
                <div className="space-y-1.5">
                  <Label htmlFor="r-wh">Warehouse</Label>
                  <select
                    id="r-wh"
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    required
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Select…</option>
                    {warehouses.data?.data
                      .filter((w) => w.outletId === tx.outletId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between rounded-md border bg-muted/30 p-3">
              <span className="text-sm text-muted-foreground">Refund total (preview)</span>
              <span className="text-lg font-semibold">{formatIdr(computedRefundTotal)}</span>
            </div>

            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRefundOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={onRefund} disabled={submitting || refundLines.length === 0}>
                {submitting ? 'Refunding…' : `Refund ${formatIdr(computedRefundTotal)}`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Items</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Line total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tx.items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="font-mono text-xs">{i.sku}</TableCell>
                    <TableCell>{i.name}</TableCell>
                    <TableCell className="text-right">{Number(i.qty)}</TableCell>
                    <TableCell className="text-right">{formatIdr(i.unitPrice)}</TableCell>
                    <TableCell className="text-right">{formatIdr(i.taxAmount)}</TableCell>
                    <TableCell className="text-right font-medium">{formatIdr(i.lineTotal)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Totals</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {tx.sessionId && (
              <div className="mb-3 rounded-md border bg-muted/30 p-2">
                <div className="text-xs uppercase text-muted-foreground">Session</div>
                <Link
                  href={`/pos/sessions/${tx.sessionId}`}
                  className="font-mono text-xs hover:underline"
                >
                  #{tx.sessionId.slice(-8)}
                </Link>
              </div>
            )}
            {customer.data?.data && (
              <div className="mb-3 rounded-md border bg-muted/30 p-2">
                <div className="text-xs uppercase text-muted-foreground">Customer</div>
                <div className="font-medium">{customer.data.data.name}</div>
                {customer.data.data.npwp && (
                  <div className="font-mono text-xs text-muted-foreground">
                    NPWP {customer.data.data.npwp}
                  </div>
                )}
              </div>
            )}
            <Row label="Subtotal" value={formatIdr(tx.subtotal)} />
            {Number(tx.serviceCharge) > 0 && (
              <Row label="Service charge" value={formatIdr(tx.serviceCharge)} />
            )}
            {Number(tx.discountTotal) > 0 && (
              <Row label="Discount" value={`−${formatIdr(tx.discountTotal)}`} />
            )}
            <Row label="Tax" value={formatIdr(tx.taxTotal)} />
            <Row label="Total" value={formatIdr(tx.grandTotal)} bold />
            <Row label="Paid" value={formatIdr(tx.paidTotal)} />
            <Row label="Change" value={formatIdr(tx.changeDue)} />
            <div className="pt-3 text-xs uppercase text-muted-foreground">Payments</div>
            {tx.payments.map((p) => (
              <Row key={p.id} label={p.method} value={formatIdr(p.amount)} />
            ))}
          </CardContent>
        </Card>
      </div>

      {tx.refunds.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Refund history</CardTitle>
            <CardDescription>{tx.refunds.length} entry/entries</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead>Return to stock</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tx.refunds.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell>{r.reason ?? '—'}</TableCell>
                    <TableCell>
                      {r.items.length} line{r.items.length === 1 ? '' : 's'}
                    </TableCell>
                    <TableCell>
                      {r.returnToStock ? (
                        <Badge variant="secondary">yes</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">no</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium text-destructive">
                      −{formatIdr(r.totalAmount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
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
