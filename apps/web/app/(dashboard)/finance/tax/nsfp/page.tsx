'use client';

import { FormEvent, useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { apiCall, ApiCallError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Allocation = {
  id: string;
  branchCode: string;
  year: number;
  startNo: number;
  endNo: number;
  nextNo: number;
  status: 'active' | 'exhausted' | 'revoked';
  remaining: number;
  capacity: number;
  notes: string | null;
  allocatedAt: string;
  exhaustedAt: string | null;
  revokedAt: string | null;
};

type Status = { remaining: number; active_ranges: number };

export default function NsfpPage() {
  const { token } = useAuth();
  const list = useApi<{ data: Allocation[] }>(token ? '/v1/finance/tax/nsfp' : null);
  const status = useApi<{ data: Status }>(token ? '/v1/finance/tax/nsfp/status' : null);

  const [branchCode, setBranchCode] = useState('000');
  const [year, setYear] = useState(new Date().getUTCFullYear());
  const [startNo, setStartNo] = useState('');
  const [endNo, setEndNo] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await apiCall('/v1/finance/tax/nsfp', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          branch_code: branchCode.trim(),
          year,
          start_no: Number(startNo),
          end_no: Number(endNo),
          notes: notes.trim() || undefined
        }
      });
      setStartNo('');
      setEndNo('');
      setNotes('');
      list.reload();
      status.reload();
    } catch (caught) {
      setErr(caught instanceof ApiCallError ? caught.message : 'Failed to record allocation');
    } finally {
      setBusy(false);
    }
  }

  async function onRevoke(id: string) {
    if (!confirm('Revoke this NSFP range? Any unused numbers will be skipped.')) return;
    try {
      await apiCall(`/v1/finance/tax/nsfp/${id}/revoke`, {
        method: 'PATCH',
        token: token ?? undefined
      });
      list.reload();
      status.reload();
    } catch (caught) {
      setErr(caught instanceof ApiCallError ? caught.message : 'Revoke failed');
    }
  }

  const rows = list.data?.data ?? [];
  const s = status.data?.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">NSFP allocations</h1>
        <p className="text-sm text-muted-foreground">
          Faktur Pajak number ranges issued by DJP. Each output PPN sale to an NPWP customer
          consumes one number from the oldest active range. Allocate more before you run out.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase text-muted-foreground">Remaining</CardTitle>
            <CardDescription>
              {s ? `Across ${s.active_ranges} active range(s)` : 'Loading…'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className={`font-mono text-3xl font-semibold ${
                (s?.remaining ?? 0) < 100 ? 'text-amber-600' : ''
              }`}
            >
              {s?.remaining ?? 0}
            </div>
            {(s?.remaining ?? 0) < 100 && (
              <p className="mt-1 text-xs text-amber-700">
                Low capacity — request a new range from DJP soon.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Record a new range</CardTitle>
            <CardDescription>
              Enter exactly what DJP issued (start + end numbers, branch code, year).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreate} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="branch">Branch</Label>
                  <Input
                    id="branch"
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value)}
                    maxLength={3}
                    pattern="\d{3}"
                    className="font-mono"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="year">Year</Label>
                  <Input
                    id="year"
                    type="number"
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="start">Start no</Label>
                  <Input
                    id="start"
                    type="number"
                    value={startNo}
                    onChange={(e) => setStartNo(e.target.value)}
                    placeholder="1"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="end">End no</Label>
                  <Input
                    id="end"
                    type="number"
                    value={endNo}
                    onChange={(e) => setEndNo(e.target.value)}
                    placeholder="100"
                    required
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="notes">Notes</Label>
                <Input
                  id="notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="optional"
                />
              </div>
              {err && (
                <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>
              )}
              <Button type="submit" disabled={busy}>
                {busy ? 'Recording…' : 'Record allocation'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All allocations ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Allocated</TableHead>
                <TableHead>Branch / Year</TableHead>
                <TableHead>Range</TableHead>
                <TableHead>Next</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs">{r.allocatedAt.slice(0, 10)}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.branchCode}-{r.year}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.startNo} – {r.endNo}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.nextNo}</TableCell>
                  <TableCell className="text-right font-mono">
                    {r.remaining} / {r.capacity}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.status === 'active'
                          ? 'default'
                          : r.status === 'exhausted'
                            ? 'secondary'
                            : 'outline'
                      }
                    >
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {r.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => onRevoke(r.id)}
                        className="text-xs text-muted-foreground hover:text-destructive hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    No NSFP ranges yet. Allocate one above after getting a number range from DJP.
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
