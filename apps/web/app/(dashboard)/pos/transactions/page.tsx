'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Outlet = { id: string; code: string };
type Tx = {
  id: string;
  outletId: string;
  receiptNumber: string;
  status: string;
  grandTotal: string;
  paidTotal: string;
  changeDue: string;
  paidAt: string | null;
  createdAt: string;
};

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'outline' | 'destructive' | 'muted'> = {
  paid: 'secondary',
  open: 'default',
  refunded: 'destructive',
  partial_refunded: 'outline',
  voided: 'muted'
};

export default function TransactionsListPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState('');
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const txs = useApi<{ data: Tx[] }>(
    token ? '/v1/pos/transactions' : null,
    { search: { status: status || undefined } }
  );
  const outletById = new Map((outlets.data?.data ?? []).map((o) => [o.id, o]));
  const list = txs.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Transactions</h1>
          <p className="text-sm text-muted-foreground">
            Click a row to inspect items, payment, and run a refund.
          </p>
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          <option value="paid">Paid</option>
          <option value="partial_refunded">Partially refunded</option>
          <option value="refunded">Refunded</option>
          <option value="voided">Voided</option>
        </select>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent transactions</CardTitle>
          <CardDescription>{list.length} of latest 100</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt</TableHead>
                <TableHead>Outlet</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Change</TableHead>
                <TableHead>Time</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((t) => {
                const outlet = outletById.get(t.outletId);
                return (
                  <TableRow
                    key={t.id}
                    className="cursor-pointer"
                    onClick={() => (window.location.href = `/pos/transactions/${t.id}`)}
                  >
                    <TableCell className="font-mono text-xs">{t.receiptNumber}</TableCell>
                    <TableCell>{outlet?.code ?? t.outletId}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[t.status] ?? 'outline'}>{t.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right font-medium">{formatIdr(t.grandTotal)}</TableCell>
                    <TableCell className="text-right">{formatIdr(t.paidTotal)}</TableCell>
                    <TableCell className="text-right">{formatIdr(t.changeDue)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(t.paidAt ?? t.createdAt).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right">
                      <Link
                        href={`/pos/transactions/${t.id}`}
                        className="inline-flex items-center text-xs text-muted-foreground hover:text-foreground"
                      >
                        Open <ChevronRight className="h-3 w-3" />
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
              {list.length === 0 && !txs.loading && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                    No transactions yet — commit one from the POS Terminal.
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
