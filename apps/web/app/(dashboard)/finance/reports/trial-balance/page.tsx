'use client';

import { useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Account = {
  code: string;
  name: string;
  type: string;
  normalBalance: string;
  debit: string;
  credit: string;
  balance: string;
};
type Report = {
  as_of: string;
  accounts: Account[];
  total_debit: string;
  total_credit: string;
  imbalance: string;
};

const TYPE_BADGE: Record<string, string> = {
  asset: 'bg-blue-50 text-blue-700',
  liability: 'bg-amber-50 text-amber-700',
  equity: 'bg-purple-50 text-purple-700',
  revenue: 'bg-green-50 text-green-700',
  contra_revenue: 'bg-green-50 text-green-700',
  expense: 'bg-red-50 text-red-700',
  contra_asset: 'bg-blue-50 text-blue-700'
};

export default function TrialBalancePage() {
  const { token } = useAuth();
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const report = useApi<{ data: Report }>(token ? '/v1/finance/reports/trial-balance' : null, {
    search: { as_of: asOf }
  });
  const data = report.data?.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Trial Balance</h1>
        <p className="text-sm text-muted-foreground">
          Every postable account with debit/credit totals up to a date. Total Dr should equal total Cr
          for a balanced book.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Date</CardTitle>
          <CardDescription>Balances accumulated up to and including this date.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="as-of">As of</Label>
              <Input
                id="as-of"
                type="date"
                value={asOf}
                onChange={(e) => setAsOf(e.target.value)}
                className="w-44"
              />
            </div>
            {data && (
              <div className="ml-auto flex gap-6 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground">Total debit</div>
                  <div className="font-mono font-semibold">{formatIdr(data.total_debit)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Total credit</div>
                  <div className="font-mono font-semibold">{formatIdr(data.total_credit)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Imbalance</div>
                  <div
                    className={`font-mono font-semibold ${
                      Math.abs(Number(data.imbalance)) < 0.5 ? 'text-green-600' : 'text-destructive'
                    }`}
                  >
                    {formatIdr(data.imbalance)}
                  </div>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Accounts ({data?.accounts.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.accounts ?? []).map((a) => (
                <TableRow key={a.code}>
                  <TableCell className="font-mono text-xs">{a.code}</TableCell>
                  <TableCell>{a.name}</TableCell>
                  <TableCell>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${
                        TYPE_BADGE[a.type] ?? 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {a.type}
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(a.debit)}</TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(a.credit)}</TableCell>
                  <TableCell className="text-right font-mono font-medium">
                    {formatIdr(a.balance)}
                  </TableCell>
                </TableRow>
              ))}
              {!report.loading && (data?.accounts.length ?? 0) === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No accounts seeded.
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
