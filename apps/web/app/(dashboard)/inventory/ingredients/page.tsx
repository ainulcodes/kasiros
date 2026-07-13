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

type Unit = { id: string; code: string; name: string };
type Ingredient = {
  id: string;
  sku: string;
  name: string;
  stockUnitId: string;
  minStock: string;
  status: string;
};

export default function IngredientsPage() {
  const { token } = useAuth();
  const units = useApi<{ data: Unit[] }>(token ? '/v1/master/units' : null);
  const list = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [stockUnitId, setStockUnitId] = useState('');
  const [minStock, setMinStock] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/inventory/ingredients', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          name: name.trim(),
          sku: sku.trim() || undefined,
          stock_unit_id: stockUnitId || undefined,
          min_stock: minStock || '0'
        }
      });
      setSku('');
      setName('');
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const unitList = units.data?.data ?? [];
  const ingredients = list.data?.data ?? [];
  const unitById = new Map(unitList.map((u) => [u.id, u]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ingredients</h1>
        <p className="text-sm text-muted-foreground">
          Raw materials consumed by recipes (distinct from saleable products in Master Barang).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add ingredient</CardTitle>
          <CardDescription>Stock unit defaults to <code className="text-xs">g</code> (gram).</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[140px_1fr_140px_120px_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="i-sku">SKU</Label>
              <Input id="i-sku" placeholder="auto" value={sku} onChange={(e) => setSku(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="i-name">Name</Label>
              <Input id="i-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="i-unit">Stock unit</Label>
              <select
                id="i-unit"
                value={stockUnitId}
                onChange={(e) => setStockUnitId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">default (g)</option>
                {unitList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="i-min">Min stock</Label>
              <Input id="i-min" inputMode="decimal" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting}>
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
          <CardTitle className="text-base">All ingredients</CardTitle>
          <CardDescription>{ingredients.length} active</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Stock unit</TableHead>
                <TableHead className="text-right">Min stock</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ingredients.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-mono text-xs">{i.sku}</TableCell>
                  <TableCell>{i.name}</TableCell>
                  <TableCell>{unitById.get(i.stockUnitId)?.code ?? '—'}</TableCell>
                  <TableCell className="text-right">{Number(i.minStock).toLocaleString('id-ID')}</TableCell>
                  <TableCell>
                    <Badge variant={i.status === 'active' ? 'secondary' : 'outline'}>{i.status}</Badge>
                  </TableCell>
                </TableRow>
              ))}
              {ingredients.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No ingredients yet.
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
