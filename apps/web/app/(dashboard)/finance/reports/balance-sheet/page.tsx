'use client';

import { useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Account = { code: string; name: string; type: string; balance: string };
type Report = {
  as_of: string;
  accounts: Account[];
  total_assets: string;
  total_liabilities: string;
  total_equity: string;
  unclosed_earnings: string;
  imbalance: string;
};

export default function BalanceSheetPage() {
  const { token } = useAuth();
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const report = useApi<{ data: Report }>(token ? '/v1/finance/reports/balance-sheet' : null, {
    search: { as_of: asOf }
  });
  const data = report.data?.data;

  const assets = (data?.accounts ?? []).filter((a) => a.type === 'asset');
  const contraAssets = (data?.accounts ?? []).filter((a) => a.type === 'contra_asset');
  const liabilities = (data?.accounts ?? []).filter((a) => a.type === 'liability');
  const equity = (data?.accounts ?? []).filter((a) => a.type === 'equity');

  const imbalance = data ? Number(data.imbalance) : 0;
  const isBalanced = Math.abs(imbalance) < 0.5;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Balance Sheet (Neraca)</h1>
        <p className="text-sm text-muted-foreground">
          Assets, liabilities, and equity at a point in time. Unclosed earnings = current-period net
          income not yet moved into Laba Ditahan by a period close.
        </p>
      </div>

      <Card>
        <CardContent className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <div className="space-y-1.5 pt-6">
            <Label htmlFor="bs-asof">As of</Label>
            <Input id="bs-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
          </div>
          {data && (
            <div className="flex items-end justify-end pt-6 text-right">
              <div>
                <div className="text-xs uppercase text-muted-foreground">Imbalance</div>
                <div
                  className={`font-mono text-lg font-semibold ${
                    isBalanced ? 'text-green-600' : 'text-destructive'
                  }`}
                >
                  {formatIdr(data.imbalance)}{' '}
                  <span className="text-xs font-normal">
                    {isBalanced ? '(balanced)' : '(mismatch — investigate)'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Aktiva (Assets)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assets.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs">{a.code}</TableCell>
                    <TableCell>{a.name}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(a.balance)}</TableCell>
                  </TableRow>
                ))}
                {contraAssets.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs text-muted-foreground">{a.code}</TableCell>
                    <TableCell className="text-muted-foreground">({a.name})</TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      −{formatIdr(a.balance)}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t-2">
                  <TableCell colSpan={2} className="font-medium">
                    Total aktiva
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold">
                    {formatIdr(data?.total_assets ?? '0')}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pasiva (Liabilities + Equity)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {liabilities.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs">{a.code}</TableCell>
                    <TableCell>{a.name}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(a.balance)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t">
                  <TableCell colSpan={2} className="text-xs font-medium uppercase text-muted-foreground">
                    Total kewajiban
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(data?.total_liabilities ?? '0')}</TableCell>
                </TableRow>
                {equity.map((a) => (
                  <TableRow key={a.code}>
                    <TableCell className="font-mono text-xs">{a.code}</TableCell>
                    <TableCell>{a.name}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(a.balance)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="font-mono text-xs italic">—</TableCell>
                  <TableCell className="italic">Unclosed earnings (current period)</TableCell>
                  <TableCell className="text-right font-mono italic">
                    {formatIdr(data?.unclosed_earnings ?? '0')}
                  </TableCell>
                </TableRow>
                <TableRow className="border-t-2">
                  <TableCell colSpan={2} className="font-medium">
                    Total pasiva
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold">
                    {formatIdr(
                      String(
                        Number(data?.total_liabilities ?? 0) +
                          Number(data?.total_equity ?? 0) +
                          Number(data?.unclosed_earnings ?? 0)
                      )
                    )}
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
