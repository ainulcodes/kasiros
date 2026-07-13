'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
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

type Shift = {
  id: string;
  outletId: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  openingFloat: string;
  cashCounted: string | null;
  cashExpected: string | null;
  variance: string | null;
};
type ZReport = {
  shiftId: string;
  outletId: string;
  status: string;
  openingFloat: string;
  cashReceived: string;
  changeReturned: string;
  payIn: string;
  payOut: string;
  drop: string;
  expectedCash: string;
  cashCounted: string | null;
  variance: string | null;
  grossSales: string;
  transactionCount: number;
  paymentsByMethod: Record<string, number>;
};

const CASH_TYPES = [
  { value: 'pay_in', label: 'Paid in' },
  { value: 'pay_out', label: 'Paid out' },
  { value: 'drop', label: 'Drop' }
];

export default function ShiftDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();

  const shifts = useApi<{ data: Shift[] }>(token ? '/v1/pos/shifts' : null);
  const report = useApi<{ data: ZReport }>(token ? `/v1/pos/shifts/${id}/z-report` : null);

  const [movementType, setMovementType] = useState('pay_out');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [cashCounted, setCashCounted] = useState('');
  const [varianceReason, setVarianceReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const shift = shifts.data?.data.find((s) => s.id === id);
  const z = report.data?.data;

  async function onAddMovement() {
    if (!amount || Number(amount) <= 0) {
      setErr('Amount must be > 0');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/pos/shifts/${id}/cash-movements`, {
        method: 'POST',
        token: token ?? undefined,
        body: { type: movementType, amount, reason: reason || undefined }
      });
      setAmount('');
      setReason('');
      report.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onClose() {
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall(`/v1/pos/shifts/${id}/close`, {
        method: 'POST',
        token: token ?? undefined,
        body: {
          cash_counted: cashCounted || undefined,
          variance_reason: varianceReason || undefined
        }
      });
      shifts.reload();
      report.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  if (!shift) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {shifts.loading ? 'Loading…' : 'Shift not found'}
      </div>
    );
  }

  const isOpen = shift.status === 'open';
  const expected = z ? Number(z.expectedCash) : 0;
  const counted = cashCounted ? Number(cashCounted) : expected;
  const previewVariance = counted - expected;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/pos/shifts"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> All shifts
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          Shift {shift.id.slice(-8)}{' '}
          <Badge variant={isOpen ? 'default' : 'secondary'} className="ml-2">
            {shift.status}
          </Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          Opened {new Date(shift.openedAt).toLocaleString('id-ID')}
          {shift.closedAt && ` · closed ${new Date(shift.closedAt).toLocaleString('id-ID')}`}
        </p>
      </div>

      {z && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Z-report</CardTitle>
            <CardDescription>
              Drawer reconciliation. Expected cash = float + cash received − change + pay_in − pay_out − drop.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm md:grid-cols-2">
            <div className="space-y-1.5">
              <Row label="Opening float" value={formatIdr(z.openingFloat)} />
              <Row label="Cash received" value={formatIdr(z.cashReceived)} />
              <Row label="Change returned" value={`−${formatIdr(z.changeReturned)}`} />
              <Row label="Pay in" value={formatIdr(z.payIn)} />
              <Row label="Pay out" value={`−${formatIdr(z.payOut)}`} />
              <Row label="Drop" value={`−${formatIdr(z.drop)}`} />
              <Row label="Expected cash" value={formatIdr(z.expectedCash)} bold />
            </div>
            <div className="space-y-1.5">
              <Row label="Gross sales" value={formatIdr(z.grossSales)} />
              <Row label="Transactions" value={String(z.transactionCount)} />
              {Object.keys(z.paymentsByMethod ?? {}).length > 0 && (
                <>
                  <div className="pt-2 text-xs uppercase text-muted-foreground">By method</div>
                  {Object.entries(z.paymentsByMethod).map(([m, v]) => (
                    <Row key={m} label={m} value={formatIdr(v)} />
                  ))}
                </>
              )}
              {!isOpen && (
                <>
                  <div className="pt-2 text-xs uppercase text-muted-foreground">Closed</div>
                  <Row label="Counted" value={formatIdr(z.cashCounted ?? '0')} />
                  <Row label="Variance" value={formatIdr(z.variance ?? '0')} bold />
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {isOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cash drawer movement</CardTitle>
            <CardDescription>
              Record paid-in / paid-out / drop while the shift is open. Affects expected cash.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-[150px_180px_1fr_140px]">
            <div className="space-y-1.5">
              <Label htmlFor="cm-type">Type</Label>
              <select
                id="cm-type"
                value={movementType}
                onChange={(e) => setMovementType(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {CASH_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cm-amount">Amount (IDR)</Label>
              <Input
                id="cm-amount"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cm-reason">Reason</Label>
              <Input
                id="cm-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Buy ice / supplier deposit / bank deposit"
              />
            </div>
            <div className="flex items-end">
              <Button className="w-full" onClick={onAddMovement} disabled={submitting}>
                {submitting ? '…' : 'Record'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Close shift</CardTitle>
            <CardDescription>
              Counts the drawer against expected cash and posts the closing report. Cannot close while
              transactions are still open in this shift.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="c-counted">Cash counted (IDR)</Label>
                <Input
                  id="c-counted"
                  inputMode="numeric"
                  value={cashCounted}
                  onChange={(e) => setCashCounted(e.target.value)}
                  placeholder={z ? z.expectedCash : '0'}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-reason">Variance reason (if any)</Label>
                <Input
                  id="c-reason"
                  value={varianceReason}
                  onChange={(e) => setVarianceReason(e.target.value)}
                  placeholder="Tip box not counted, missed pay-out, etc."
                />
              </div>
            </div>
            <div className="rounded-md border bg-muted/30 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Expected</span>
                <span>{z ? formatIdr(z.expectedCash) : '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Counted</span>
                <span>{cashCounted ? formatIdr(cashCounted) : '—'}</span>
              </div>
              <div className="mt-1 flex justify-between border-t pt-1 font-medium">
                <span>Variance</span>
                <span
                  className={
                    Math.abs(previewVariance) < 0.5
                      ? ''
                      : previewVariance > 0
                        ? 'text-green-600'
                        : 'text-destructive'
                  }
                >
                  {formatIdr(previewVariance)}
                </span>
              </div>
            </div>
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end">
              <Button onClick={onClose} disabled={submitting}>
                {submitting ? 'Closing…' : 'Close shift'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Movement history — pulled from the stock-movement ledger filtered by referenceType isn't
          a clean fit; for now the Z-report aggregates already expose the totals. A per-movement
          drilldown can land once the cash_drawer_movement listing endpoint is added. */}
      {!isOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Closing record</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Field</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Cash expected</TableCell>
                  <TableCell className="text-right">{formatIdr(shift.cashExpected ?? '0')}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Cash counted</TableCell>
                  <TableCell className="text-right">{formatIdr(shift.cashCounted ?? '0')}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Variance</TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatIdr(shift.variance ?? '0')}
                  </TableCell>
                </TableRow>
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
