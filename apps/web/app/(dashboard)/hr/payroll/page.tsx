'use client';

import Link from 'next/link';
import { useState } from 'react';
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

type Period = {
  id: string;
  year: number;
  month: number;
  status: 'open' | 'run' | 'closed';
  openedAt: string;
  closedAt: string | null;
};
type Run = {
  id: string;
  payrollPeriodId: string;
  journalId: string | null;
  runAt: string;
  totalGross: string;
  totalPph21: string;
  totalBpjsEmployee: string;
  totalBpjsEmployer: string;
  totalNet: string;
};
type BpjsRate = {
  program: string;
  employerPct: string;
  employeePct: string;
  wageCap: string | null;
  tenantId: string | null;
  effectiveFrom: string;
};

const now = () => {
  const d = new Date();
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
};

export default function PayrollPage() {
  const { token } = useAuth();
  const periods = useApi<{ data: Period[] }>(token ? '/v1/hr/payroll/periods' : null);
  const rates = useApi<{ data: BpjsRate[] }>(token ? '/v1/hr/bpjs-rates' : null);

  const [year, setYear] = useState(now().year);
  const [month, setMonth] = useState(now().month);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function onOpenPeriod() {
    setBusy('open'); setErr(null); setInfo(null);
    try {
      await apiCall('/v1/hr/payroll/periods', {
        method: 'POST', token: token ?? undefined, body: { year, month }
      });
      periods.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally { setBusy(null); }
  }

  async function onRunPeriod(p: Period) {
    if (!confirm(
      `Run payroll for ${p.year}-${String(p.month).padStart(2, '0')}? This computes PPh 21 + BPJS ` +
      `for every active employee, posts a journal, and cannot be undone.`
    )) return;
    setBusy(p.id); setErr(null); setInfo(null);
    try {
      const res = await apiCall<{ data: Run }>(`/v1/hr/payroll/periods/${p.id}/run`, {
        method: 'POST', token: token ?? undefined, body: {}
      });
      setInfo(`Posted: net Rp${Number(res.data.totalNet).toLocaleString('id-ID')}, PPh21 Rp${Number(res.data.totalPph21).toLocaleString('id-ID')}, journal ${res.data.journalId?.slice(-8)}`);
      periods.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally { setBusy(null); }
  }

  const list = periods.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Payroll</h1>
        <p className="text-sm text-muted-foreground">
          Monthly payroll. Each run computes PPh 21 (§9.10) and BPJS (§9.11) per active employee, then
          posts a balanced journal: Dr Gaji + Cr Hutang PPh21 + Cr Hutang BPJS + Cr Kas (net).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open a payroll period</CardTitle>
          <CardDescription>One row per (year, month). Once <em>run</em>, it cannot be re-run.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pp-year">Year</Label>
              <Input id="pp-year" type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-28" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pp-month">Month</Label>
              <Input id="pp-month" type="number" min={1} max={12} value={month} onChange={(e) => setMonth(Math.max(1, Math.min(12, Number(e.target.value))))} className="w-20" />
            </div>
            <Button onClick={onOpenPeriod} disabled={busy === 'open'}>
              {busy === 'open' ? '…' : 'Open period'}
            </Button>
          </div>
          {err && <p className="mt-3 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
          {info && <p className="mt-3 rounded-md bg-green-50 p-2 text-sm text-green-700">{info}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Periods</CardTitle>
          <CardDescription>{list.length} total</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Year-Month</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono">
                    {p.year}-{String(p.month).padStart(2, '0')}
                  </TableCell>
                  <TableCell>
                    <Badge variant={p.status === 'open' ? 'default' : 'secondary'}>{p.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(p.openedAt).toLocaleString('id-ID')}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.status === 'open' && (
                      <Button size="sm" onClick={() => onRunPeriod(p)} disabled={!!busy}>
                        Run payroll
                      </Button>
                    )}
                    {p.status === 'run' && (
                      <Link href={`/hr/payroll/${p.id}`}>
                        <Button size="sm" variant="outline">View run</Button>
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {list.length === 0 && !periods.loading && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                    No periods yet — open one above to start.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">BPJS rates in effect</CardTitle>
          <CardDescription>
            Indonesian 2024 defaults seeded at install. Tenant overrides can be added at the DB level.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Program</TableHead>
                <TableHead className="text-right">Employer %</TableHead>
                <TableHead className="text-right">Employee %</TableHead>
                <TableHead className="text-right">Wage cap</TableHead>
                <TableHead>Effective from</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(rates.data?.data ?? []).map((r) => (
                <TableRow key={`${r.program}-${r.effectiveFrom}-${r.tenantId ?? 'sys'}`}>
                  <TableCell className="uppercase">{r.program}</TableCell>
                  <TableCell className="text-right font-mono">{(Number(r.employerPct) * 100).toFixed(2)}%</TableCell>
                  <TableCell className="text-right font-mono">{(Number(r.employeePct) * 100).toFixed(2)}%</TableCell>
                  <TableCell className="text-right font-mono">
                    {r.wageCap ? formatIdr(r.wageCap) : '—'}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.effectiveFrom}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
