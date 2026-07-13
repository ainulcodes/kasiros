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

type Outlet = { id: string; code: string; name: string };
type Warehouse = {
  id: string;
  code: string;
  name: string;
  outletId: string;
  storageType: string;
  isActive: boolean;
};

export default function WarehousesPage() {
  const { token } = useAuth();
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const list = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);

  const [outletId, setOutletId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [storageType, setStorageType] = useState('ambient');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!outletId || !code.trim() || !name.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/inventory/warehouses', {
        method: 'POST',
        token: token ?? undefined,
        body: { outlet_id: outletId, code: code.trim(), name: name.trim(), storage_type: storageType }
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

  const outletList = outlets.data?.data ?? [];
  const warehouses = list.data?.data ?? [];
  const outletById = new Map(outletList.map((o) => [o.id, o]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Warehouses</h1>
        <p className="text-sm text-muted-foreground">
          A warehouse is a physical storage location attached to an outlet (e.g. Kitchen, Bar, Dry Storage).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add warehouse</CardTitle>
          <CardDescription>Storage type drives temperature alerts later.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[1fr_140px_1fr_140px_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="w-outlet">Outlet</Label>
              <select
                id="w-outlet"
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select…</option>
                {outletList.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="w-code">Code</Label>
              <Input id="w-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="w-name">Name</Label>
              <Input id="w-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="w-type">Storage</Label>
              <select
                id="w-type"
                value={storageType}
                onChange={(e) => setStorageType(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="ambient">Ambient</option>
                <option value="chiller">Chiller</option>
                <option value="freezer">Freezer</option>
                <option value="dry">Dry</option>
              </select>
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting || outletList.length === 0}>
                {submitting ? 'Saving…' : 'Add'}
              </Button>
            </div>
            {err && (
              <p className="col-span-full rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All warehouses</CardTitle>
          <CardDescription>{warehouses.length} active</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Outlet</TableHead>
                <TableHead>Storage</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {warehouses.map((w) => (
                <TableRow key={w.id}>
                  <TableCell className="font-mono text-xs">{w.code}</TableCell>
                  <TableCell>{w.name}</TableCell>
                  <TableCell>{outletById.get(w.outletId)?.code ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{w.storageType}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={w.isActive ? 'secondary' : 'outline'}>
                      {w.isActive ? 'active' : 'inactive'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {warehouses.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No warehouses yet.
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
