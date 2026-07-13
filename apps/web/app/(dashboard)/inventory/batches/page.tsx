'use client';

import { useMemo, useState } from 'react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Batch = {
  id: string;
  ingredientId: string;
  warehouseId: string;
  batchNo: string;
  supplierLotNo: string | null;
  expiryDate: string | null;
  manufacturingDate: string | null;
  receivedAt: string;
  qtyReceived: string;
  qtyRemaining: string;
  unitCost: string;
  status: string;
};
type Ingredient = { id: string; sku: string; name: string };
type Warehouse = { id: string; code: string; name: string };

function daysUntil(date: string | null) {
  if (!date) return Number.POSITIVE_INFINITY;
  const diff = (new Date(date).getTime() - Date.now()) / 86_400_000;
  return Math.floor(diff);
}

function expiryStyle(days: number): string {
  if (days < 0) return 'bg-rose-50 text-rose-700 border-rose-200';
  if (days <= 7) return 'bg-amber-50 text-amber-700 border-amber-200';
  if (days <= 30) return 'bg-yellow-50 text-yellow-700 border-yellow-200';
  return '';
}

export default function BatchesPage() {
  const { token } = useAuth();
  const [ingredientId, setIngredientId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [activeOnly, setActiveOnly] = useState(true);

  const search = useMemo(() => {
    const s: Record<string, string> = {};
    if (ingredientId) s.ingredient_id = ingredientId;
    if (warehouseId) s.warehouse_id = warehouseId;
    if (activeOnly) s.active_only = 'true';
    return s;
  }, [ingredientId, warehouseId, activeOnly]);

  const list = useApi<{ data: Batch[] }>(token ? '/v1/inventory/batches' : null, { search });
  const expiring = useApi<{ data: { cutoff: string; days: number; batches: Batch[] } }>(
    token ? '/v1/inventory/batches/expiring' : null,
    { search: { days: '30' } }
  );
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);
  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);

  const ingById = new Map((ingredients.data?.data ?? []).map((i) => [i.id, i]));
  const whById = new Map((warehouses.data?.data ?? []).map((w) => [w.id, w]));
  const batches = list.data?.data ?? [];
  const nearExpiry = expiring.data?.data?.batches ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Batches</h1>
        <p className="text-sm text-muted-foreground">
          Batch-level traceability for inventory. Each goods-receipt line creates one batch; POS
          commits consume batches in <strong>FEFO</strong> order (first-expired-first-out).
        </p>
      </div>

      {nearExpiry.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader>
            <CardTitle className="text-base">Expiring soon ({nearExpiry.length})</CardTitle>
            <CardDescription>
              Active batches with positive qty whose expiry is within 30 days.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch #</TableHead>
                  <TableHead>Ingredient</TableHead>
                  <TableHead>Warehouse</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Days left</TableHead>
                  <TableHead className="text-right">Qty remaining</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {nearExpiry.map((b) => {
                  const d = daysUntil(b.expiryDate);
                  return (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs">{b.batchNo}</TableCell>
                      <TableCell>{ingById.get(b.ingredientId)?.name ?? b.ingredientId.slice(-8)}</TableCell>
                      <TableCell>{whById.get(b.warehouseId)?.code ?? '—'}</TableCell>
                      <TableCell className="font-mono">{b.expiryDate}</TableCell>
                      <TableCell className={`text-right font-mono ${expiryStyle(d)}`}>
                        {d < 0 ? `${-d} days expired` : `${d} days`}
                      </TableCell>
                      <TableCell className="text-right font-mono">{Number(b.qtyRemaining)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Label htmlFor="b-ing">Ingredient</Label>
            <select
              id="b-ing"
              value={ingredientId}
              onChange={(e) => setIngredientId(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">All</option>
              {(ingredients.data?.data ?? []).map((i) => (
                <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="b-wh">Warehouse</Label>
            <select
              id="b-wh"
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">All</option>
              {(warehouses.data?.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm">
              <input
                type="checkbox"
                checked={activeOnly}
                onChange={(e) => setActiveOnly(e.target.checked)}
                className="h-4 w-4"
              />
              Active + qty &gt; 0 only
            </label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All batches</CardTitle>
          <CardDescription>{batches.length} matches · sorted by expiry, then received</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Batch #</TableHead>
                <TableHead>Supplier lot</TableHead>
                <TableHead>Ingredient</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead>Expiry</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => {
                const d = daysUntil(b.expiryDate);
                return (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono text-xs">{b.batchNo}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{b.supplierLotNo ?? '—'}</TableCell>
                    <TableCell>{ingById.get(b.ingredientId)?.name ?? b.ingredientId.slice(-8)}</TableCell>
                    <TableCell>{whById.get(b.warehouseId)?.code ?? '—'}</TableCell>
                    <TableCell className={`font-mono ${b.expiryDate ? expiryStyle(d) : ''}`}>
                      {b.expiryDate ?? '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">{Number(b.qtyReceived)}</TableCell>
                    <TableCell className="text-right font-mono font-medium">{Number(b.qtyRemaining)}</TableCell>
                    <TableCell className="text-right font-mono">{formatIdr(b.unitCost)}</TableCell>
                    <TableCell>
                      <Badge variant={b.status === 'active' ? 'secondary' : 'outline'}>{b.status}</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
              {batches.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-sm text-muted-foreground">
                    No batches. Receive stock via a goods receipt with an expiry_date to populate this.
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
