'use client';

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Summary = {
  from: string;
  to: string;
  output_ppn: string;
  input_ppn: string;
  net_payable: string;
  status: 'payable' | 'refundable' | 'nil';
};
type Invoice = {
  direction: 'output' | 'input';
  journal_id: string;
  date: string;
  source_type: string;
  source_id: string;
  reference_no: string;
  description: string | null;
  ppn_amount: string;
};
type Period = { year: number; month: number; label: string };

function currentYM() {
  const d = new Date();
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export default function TaxPage() {
  const { token } = useAuth();
  const initial = currentYM();
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const search = useMemo(() => ({ year: String(year), month: String(month) }), [year, month]);

  const periods = useApi<{ data: Period[] }>(token ? '/v1/finance/tax/ppn/periods' : null);
  const summary = useApi<{ data: Summary }>(token ? '/v1/finance/tax/ppn/summary' : null, { search });
  const invoices = useApi<{ data: { invoices: Invoice[] } }>(
    token ? '/v1/finance/tax/ppn/invoices' : null,
    { search }
  );

  const s = summary.data?.data;
  const list = invoices.data?.data?.invoices ?? [];
  const monthsList = periods.data?.data ?? [];
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const apiBase =
    typeof window !== 'undefined' && process.env.NEXT_PUBLIC_API_URL
      ? process.env.NEXT_PUBLIC_API_URL
      : 'http://localhost:4000';

  async function onDownload() {
    if (!token) return;
    setDownloadErr(null);
    const res = await fetch(
      `${apiBase}/v1/finance/tax/exports/efaktur.csv?year=${year}&month=${month}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    if (!res.ok) {
      const body = await res.text();
      setDownloadErr(`Download failed (${res.status}): ${body || res.statusText}`);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `efaktur-${year}-${String(month).padStart(2, '0')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tax (PPN)</h1>
        <p className="text-sm text-muted-foreground">
          Indonesian VAT engine. PPN Keluaran (output) is the tax you collect on sales; PPN Masukan
          (input) is the tax you paid on purchases. Net payable = output − input.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Period</CardTitle>
          <CardDescription>
            Switch between months. Only months with PPN activity appear in the quick-pick.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="t-year">Year</Label>
              <input
                id="t-year"
                type="number"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="flex h-10 w-28 rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-month">Month</Label>
              <input
                id="t-month"
                type="number"
                min={1}
                max={12}
                value={month}
                onChange={(e) => setMonth(Math.min(12, Math.max(1, Number(e.target.value))))}
                className="flex h-10 w-20 rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {monthsList.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setYear(p.year);
                    setMonth(p.month);
                  }}
                  className={`rounded-md border px-2 py-1 font-mono text-xs ${
                    p.year === year && p.month === month
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'hover:bg-accent'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase text-muted-foreground">
              PPN Keluaran (output)
            </CardTitle>
            <CardDescription>Tax collected on sales</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{formatIdr(s?.output_ppn ?? '0')}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase text-muted-foreground">
              PPN Masukan (input)
            </CardTitle>
            <CardDescription>Tax paid on purchases</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-semibold">{formatIdr(s?.input_ppn ?? '0')}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase text-muted-foreground">Net payable</CardTitle>
            <CardDescription>
              {s?.status === 'payable'
                ? 'Owe to DJP this period'
                : s?.status === 'refundable'
                  ? 'Credit forward / claim refund'
                  : 'Nothing due'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className={`font-mono text-2xl font-semibold ${
                s?.status === 'payable'
                  ? 'text-destructive'
                  : s?.status === 'refundable'
                    ? 'text-green-600'
                    : ''
              }`}
            >
              {formatIdr(s?.net_payable ?? '0')}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="text-base">e-Faktur export</CardTitle>
            <CardDescription>
              Output PPN for {year}-{String(month).padStart(2, '0')} in DJP CSV format (FK rows).
              {' '}<code className="text-xs">NOMOR_FAKTUR</code> is filled from your active{' '}
              <a href="/finance/tax/nsfp" className="underline">NSFP allocations</a> (assigned at
              POS commit for NPWP customers). Walk-in sales still emit blank — those rows aren&apos;t
              submittable to DJP without a customer NPWP.
            </CardDescription>
          </div>
          <Button onClick={onDownload} disabled={!token || (s ? Number(s.output_ppn) === 0 : true)}>
            <Download className="mr-2 h-4 w-4" />
            Download CSV
          </Button>
        </CardHeader>
        {downloadErr && (
          <CardContent>
            <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{downloadErr}</p>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Invoices ({list.length})</CardTitle>
          <CardDescription>
            Every source document that contributed PPN this period.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Direction</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">PPN</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((inv) => (
                <TableRow key={inv.journal_id}>
                  <TableCell className="text-xs">{inv.date}</TableCell>
                  <TableCell>
                    <Badge variant={inv.direction === 'output' ? 'default' : 'secondary'}>
                      {inv.direction}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{inv.source_type}</TableCell>
                  <TableCell className="font-mono text-xs">{inv.reference_no}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{inv.description ?? '—'}</TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(inv.ppn_amount)}</TableCell>
                </TableRow>
              ))}
              {list.length === 0 && !invoices.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No PPN activity in this period.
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
