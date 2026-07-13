'use client';

import { useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Line = { code: string; name: string; type: string; net: string };
type Report = {
  from: string;
  to: string;
  accounts: Line[];
  gross_revenue: string;
  contra_revenue: string;
  net_revenue: string;
  total_expense: string;
  net_income: string;
};

function thisMonthBounds() {
  const today = new Date();
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    .toISOString().slice(0, 10);
  const todayStr = today.toISOString().slice(0, 10);
  return { from: first, to: todayStr };
}

export default function IncomeStatementPage() {
  const { token } = useAuth();
  const bounds = thisMonthBounds();
  const [from, setFrom] = useState(bounds.from);
  const [to, setTo] = useState(bounds.to);
  const report = useApi<{ data: Report }>(token ? '/v1/finance/reports/income-statement' : null, {
    search: { from, to }
  });
  const data = report.data?.data;

  const revenue = (data?.accounts ?? []).filter((a) => a.type === 'revenue');
  const contra = (data?.accounts ?? []).filter((a) => a.type === 'contra_revenue');
  const expense = (data?.accounts ?? []).filter((a) => a.type === 'expense');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Income Statement (Laporan Laba Rugi)</h1>
        <p className="text-sm text-muted-foreground">
          Revenue, contra-revenue (discounts/refunds), expenses, and net income for the period.
        </p>
      </div>

      <Card>
        <CardContent className="grid gap-3 sm:grid-cols-[180px_180px_1fr]">
          <div className="space-y-1.5 pt-6">
            <Label htmlFor="is-from">From</Label>
            <Input id="is-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5 pt-6">
            <Label htmlFor="is-to">To</Label>
            <Input id="is-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          {data && (
            <div className="flex items-end justify-end pt-6 text-right">
              <div>
                <div className="text-xs uppercase text-muted-foreground">Net income</div>
                <div
                  className={`font-mono text-2xl font-semibold ${
                    Number(data.net_income) >= 0 ? 'text-green-600' : 'text-destructive'
                  }`}
                >
                  {formatIdr(data.net_income)}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pendapatan</CardTitle>
            <CardDescription>Gross revenue minus contra (discounts, refunds).</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {revenue.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs">{a.code}</TableCell>
                    <TableCell>{a.name}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(a.net)}</TableCell>
                  </TableRow>
                ))}
                {contra.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs text-muted-foreground">{a.code}</TableCell>
                    <TableCell className="text-muted-foreground">({a.name})</TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      −{formatIdr(a.net)}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t-2">
                  <TableCell colSpan={2} className="font-medium">
                    Pendapatan bersih
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold">
                    {formatIdr(data?.net_revenue ?? '0')}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Beban</CardTitle>
            <CardDescription>HPP + operating expenses for the period.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {expense.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs">{a.code}</TableCell>
                    <TableCell>{a.name}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(a.net)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t-2">
                  <TableCell colSpan={2} className="font-medium">
                    Total beban
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold">
                    {formatIdr(data?.total_expense ?? '0')}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
