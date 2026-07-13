'use client';

import { FormEvent, useState } from 'react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Outlet = {
  id: string;
  code: string;
  name: string;
  timezone: string;
  defaultTaxRate: string;
  status: string;
  createdAt: string;
};

export default function OutletsPage() {
  const { token } = useAuth();
  const list = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/pos/outlets', {
        method: 'POST',
        token: token ?? undefined,
        body: { code: code.trim(), name: name.trim() }
      });
      setCode('');
      setName('');
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const outlets = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Outlets</h1>
        <p className="text-sm text-muted-foreground">
          Each outlet has its own tax rate, currency, and shift book.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add outlet</CardTitle>
          <CardDescription>Defaults to PPN 11%, IDR, Asia/Jakarta timezone.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[160px_1fr_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="o-code">Code</Label>
              <Input
                id="o-code"
                placeholder="JKT-MTG-01"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="o-name">Name</Label>
              <Input
                id="o-name"
                placeholder="Menteng Cabang Utama"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Saving…' : 'Add'}
              </Button>
            </div>
            {err && (
              <p className="col-span-full rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {err}
              </p>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All outlets</CardTitle>
          <CardDescription>{outlets.length} active</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Tax rate</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {outlets.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="font-mono text-xs">{o.code}</TableCell>
                  <TableCell>{o.name}</TableCell>
                  <TableCell>{Number(o.defaultTaxRate).toFixed(2)}%</TableCell>
                  <TableCell>
                    <Badge variant={o.status === 'active' ? 'secondary' : 'outline'}>{o.status}</Badge>
                  </TableCell>
                </TableRow>
              ))}
              {outlets.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                    No outlets yet — create one above to start using POS.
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
