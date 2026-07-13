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

type RunLine = {
  id: string;
  employeeId: string;
  gross: string;
  pph21Monthly: string;
  jhtEmployee: string;
  jpEmployee: string;
  kesehatanEmployee: string;
  jhtEmployer: string;
  jpEmployer: string;
  jkkEmployer: string;
  jkmEmployer: string;
  kesehatanEmployer: string;
  netTakeHome: string;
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
  lines: RunLine[];
};
type PeriodWithRuns = {
  period: { id: string; year: number; month: number; status: string };
  runs: Run[];
};
type Employee = { id: string; name: string; code: string | null };

export default function PayrollPeriodDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const periodRuns = useApi<{ data: PeriodWithRuns }>(token ? `/v1/hr/payroll/periods/${id}/runs` : null);
  const employees = useApi<{ data: Employee[] }>(token ? '/v1/hr/employees' : null);

  const data = periodRuns.data?.data;
  if (!data) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {periodRuns.loading ? 'Loading…' : 'Period not found'}
      </div>
    );
  }
  const { period, runs } = data;
  const run = runs[0]; // we only run once per period for now
  const empById = new Map((employees.data?.data ?? []).map((e) => [e.id, e]));

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/hr/payroll"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> All periods
        </Link>
        <h1 className="font-mono text-2xl font-semibold tracking-tight">
          {period.year}-{String(period.month).padStart(2, '0')}{' '}
          <Badge variant="secondary" className="ml-2">{period.status}</Badge>
        </h1>
      </div>

      {!run ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            No payroll run on this period yet.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs uppercase text-muted-foreground">Total gross</CardTitle></CardHeader>
              <CardContent><div className="font-mono text-xl font-semibold">{formatIdr(run.totalGross)}</div></CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs uppercase text-muted-foreground">PPh 21</CardTitle></CardHeader>
              <CardContent><div className="font-mono text-xl font-semibold text-destructive">−{formatIdr(run.totalPph21)}</div></CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs uppercase text-muted-foreground">BPJS (e/r + e/e)</CardTitle></CardHeader>
              <CardContent>
                <div className="font-mono text-base">{formatIdr(Number(run.totalBpjsEmployer) + Number(run.totalBpjsEmployee))}</div>
                <div className="text-xs text-muted-foreground">
                  er {formatIdr(run.totalBpjsEmployer)} · ee {formatIdr(run.totalBpjsEmployee)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-xs uppercase text-muted-foreground">Net paid</CardTitle></CardHeader>
              <CardContent>
                <div className="font-mono text-xl font-semibold text-green-700">{formatIdr(run.totalNet)}</div>
                {run.journalId && (
                  <Link href="/finance/journals" className="font-mono text-xs hover:underline">
                    journal {run.journalId.slice(-8)}
                  </Link>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Per-employee slip</CardTitle>
              <CardDescription>Each row is one slip — gross down to net.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">PPh 21</TableHead>
                    <TableHead className="text-right">BPJS (e/e)</TableHead>
                    <TableHead className="text-right">BPJS (e/r)</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {run.lines.map((l) => {
                    const e = empById.get(l.employeeId);
                    const bpjsE = Number(l.jhtEmployee) + Number(l.jpEmployee) + Number(l.kesehatanEmployee);
                    const bpjsR = Number(l.jhtEmployer) + Number(l.jpEmployer) + Number(l.jkkEmployer) + Number(l.jkmEmployer) + Number(l.kesehatanEmployer);
                    return (
                      <TableRow key={l.id}>
                        <TableCell>
                          <div className="font-medium">{e?.name ?? l.employeeId.slice(-8)}</div>
                          <div className="font-mono text-xs text-muted-foreground">{e?.code ?? '—'}</div>
                        </TableCell>
                        <TableCell className="text-right font-mono">{formatIdr(l.gross)}</TableCell>
                        <TableCell className="text-right font-mono text-destructive">−{formatIdr(l.pph21Monthly)}</TableCell>
                        <TableCell className="text-right font-mono text-destructive">−{formatIdr(bpjsE)}</TableCell>
                        <TableCell className="text-right font-mono text-muted-foreground">{formatIdr(bpjsR)}</TableCell>
                        <TableCell className="text-right font-mono font-semibold text-green-700">{formatIdr(l.netTakeHome)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
