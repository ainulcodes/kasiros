'use client';

import Link from 'next/link';
import { use } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type SessionTx = {
  id: string;
  receiptNumber: string;
  status: string;
  grandTotal: string;
  paidTotal: string;
  changeDue: string;
  paidAt: string | null;
};
type SessionDetail = {
  id: string;
  tableId: string | null;
  status: 'open' | 'closed' | 'voided';
  pax: number;
  openedAt: string;
  closedAt: string | null;
  notes: string | null;
  transactions: SessionTx[];
  sessionTotal: string;
};

export default function SessionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: SessionDetail }>(token ? `/v1/pos/sessions/${id}` : null);
  const s = detail.data?.data;

  if (!s) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {detail.loading ? 'Loading…' : 'Session not found'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/pos/tables"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> Tables
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          Session {s.id.slice(-8)}{' '}
          <Badge variant={s.status === 'open' ? 'default' : 'secondary'} className="ml-2">
            {s.status}
          </Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          Opened {new Date(s.openedAt).toLocaleString('id-ID')}
          {s.closedAt && ` · closed ${new Date(s.closedAt).toLocaleString('id-ID')}`}
          {' '}· pax {s.pax}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bill</CardTitle>
          <CardDescription>
            All transactions on this session. Multiple lines = split-bill across multiple commits.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Paid at</TableHead>
                <TableHead className="text-right">Grand total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.transactions.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>
                    <Link href={`/pos/transactions/${t.id}`} className="font-mono text-xs hover:underline">
                      {t.receiptNumber}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant={t.status === 'paid' ? 'secondary' : 'outline'}>{t.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {t.paidAt ? new Date(t.paidAt).toLocaleString('id-ID') : '—'}
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(t.grandTotal)}</TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(t.paidTotal)}</TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(t.changeDue)}</TableCell>
                </TableRow>
              ))}
              {s.transactions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No transactions yet — ring up an order at /pos with this session selected.
                  </TableCell>
                </TableRow>
              )}
              <TableRow className="border-t-2">
                <TableCell colSpan={3} className="font-medium">Session total</TableCell>
                <TableCell className="text-right font-mono font-semibold">
                  {formatIdr(s.sessionTotal)}
                </TableCell>
                <TableCell></TableCell>
                <TableCell></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
