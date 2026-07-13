'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

type Journal = {
  id: string;
  journalType: string;
  sourceType: string | null;
  sourceId: string | null;
  referenceNo: string;
  date: string;
  description: string | null;
  totalDebit: string;
  totalCredit: string;
  status: string;
  postedAt: string | null;
};

type Account = { id: string; code: string; name: string };

type JournalLine = {
  id: string;
  accountId: string;
  debit: string;
  credit: string;
  description: string | null;
};

type JournalDetail = Journal & { lines: JournalLine[] };

export default function JournalsPage() {
  const { token } = useAuth();
  const [type, setType] = useState('');
  const journals = useApi<{ data: Journal[] }>(
    token ? '/v1/finance/journals' : null,
    { search: { type: type || undefined } }
  );
  const accounts = useApi<{ data: Account[] }>(token ? '/v1/finance/chart-of-accounts' : null);
  const accountById = new Map((accounts.data?.data ?? []).map((a) => [a.id, a]));

  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useApi<{ data: JournalDetail }>(
    openId && token ? `/v1/finance/journals/${openId}` : null
  );

  const list = journals.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Journals</h1>
          <p className="text-sm text-muted-foreground">
            Append-only ledger. Sale commits post automatically (
            <code className="text-xs">Dr Kas; Cr Pendapatan; Cr PPN Keluaran</code>); refunds post reversing entries.
          </p>
        </div>
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          <option value="">All types</option>
          <option value="sale">Sale</option>
          <option value="reversing">Reversing</option>
          <option value="purchase">Purchase</option>
          <option value="payroll">Payroll</option>
          <option value="adjustment">Adjustment</option>
          <option value="opening">Opening</option>
        </select>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent journal entries</CardTitle>
          <CardDescription>{list.length} of latest 200</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Debit / Credit</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((j) => (
                <TableRow key={j.id} className="cursor-pointer" onClick={() => setOpenId(openId === j.id ? null : j.id)}>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(j.date).toLocaleDateString('id-ID')}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{j.referenceNo}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        j.journalType === 'sale'
                          ? 'default'
                          : j.journalType === 'reversing'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {j.journalType}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs truncate">{j.description ?? '—'}</TableCell>
                  <TableCell className="text-right font-medium">{formatIdr(j.totalDebit)}</TableCell>
                  <TableCell className="text-right">
                    <Button size="icon" variant="ghost" className="h-7 w-7">
                      <ChevronRight
                        className={`h-4 w-4 transition-transform ${openId === j.id ? 'rotate-90' : ''}`}
                      />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {list.length === 0 && !journals.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No journals yet — POS commits will populate this list.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {openId && detail.data && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">
                <span className="font-mono">{detail.data.data.referenceNo}</span>
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setOpenId(null)}>
                Close
              </Button>
            </div>
            <CardDescription>{detail.data.data.description ?? '—'}</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Debit</TableHead>
                  <TableHead className="text-right">Credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.data.data.lines.map((l) => {
                  const acc = accountById.get(l.accountId);
                  return (
                    <TableRow key={l.id}>
                      <TableCell>
                        <div className="font-mono text-xs">{acc?.code ?? l.accountId}</div>
                        <div className="text-sm">{acc?.name ?? ''}</div>
                      </TableCell>
                      <TableCell className="text-sm">{l.description ?? '—'}</TableCell>
                      <TableCell className="text-right font-mono">
                        {Number(l.debit) > 0 ? formatIdr(l.debit) : '—'}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {Number(l.credit) > 0 ? formatIdr(l.credit) : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })}
                <TableRow className="bg-muted/40">
                  <TableCell colSpan={2} className="font-medium">
                    Total
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatIdr(detail.data.data.totalDebit)}
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatIdr(detail.data.data.totalCredit)}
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
