'use client';

import { useState } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Warehouse = { id: string; code: string; name: string };
type Ingredient = { id: string; sku: string; name: string; minStock: string };
type Balance = {
  ingredientId: string;
  warehouseId: string;
  qtyOnHand: string;
  qtyReserved: string;
  lastMovementAt: string | null;
};

export default function BalancesPage() {
  const { token } = useAuth();
  const [warehouseId, setWarehouseId] = useState('');
  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);
  const balances = useApi<{ data: Balance[] }>(
    token ? '/v1/inventory/stock-balances' : null,
    { search: { warehouse_id: warehouseId || undefined } }
  );

  const [rebuildLoading, setRebuildLoading] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function rebuild() {
    setRebuildLoading(true);
    setInfo(null);
    setErr(null);
    try {
      const res = await apiCall<{ data: { rebuilt_rows: number } }>(
        '/v1/inventory/stock-balances:rebuild',
        { method: 'POST', token: token ?? undefined, body: {} }
      );
      setInfo(`Rebuilt ${res.data.rebuilt_rows} balance row(s) from the ledger.`);
      balances.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setRebuildLoading(false);
    }
  }

  const whList = warehouses.data?.data ?? [];
  const ingList = ingredients.data?.data ?? [];
  const ingById = new Map(ingList.map((i) => [i.id, i]));
  const whById = new Map(whList.map((w) => [w.id, w]));
  const rows = balances.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Stock balances</h1>
          <p className="text-sm text-muted-foreground">
            Materialised view of <code className="text-xs">ingredient_warehouse_balance</code>. Updated atomically with every stock_movement.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            className="flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">All warehouses</option>
            {whList.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
          <Button variant="outline" size="sm" onClick={rebuild} disabled={rebuildLoading}>
            <RefreshCw className={`mr-2 h-3 w-3 ${rebuildLoading ? 'animate-spin' : ''}`} />
            {rebuildLoading ? 'Rebuilding…' : 'Reconcile'}
          </Button>
        </div>
      </div>

      {info && <p className="rounded-md bg-secondary p-2 text-sm">{info}</p>}
      {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Current stock</CardTitle>
          <CardDescription>{rows.length} row(s)</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ingredient</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead className="text-right">On hand</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead>Last movement</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const ing = ingById.get(r.ingredientId);
                const wh = whById.get(r.warehouseId);
                const onHand = Number(r.qtyOnHand);
                const min = ing ? Number(ing.minStock) : 0;
                const lowStock = onHand < min || onHand < 0;
                return (
                  <TableRow key={`${r.ingredientId}:${r.warehouseId}`}>
                    <TableCell>
                      <div className="font-medium">{ing?.name ?? r.ingredientId}</div>
                      <div className="font-mono text-xs text-muted-foreground">{ing?.sku ?? '—'}</div>
                    </TableCell>
                    <TableCell>{wh?.code ?? r.warehouseId}</TableCell>
                    <TableCell className="text-right font-medium">
                      {Number(r.qtyOnHand).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-right">
                      {Number(r.qtyReserved).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.lastMovementAt ? new Date(r.lastMovementAt).toLocaleString('id-ID') : '—'}
                    </TableCell>
                    <TableCell>
                      {lowStock && (
                        <Badge variant="destructive" className="gap-1">
                          <TriangleAlert className="h-3 w-3" /> low
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {rows.length === 0 && !balances.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No stock yet — record an opening movement on the Recipes / Movements pages.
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
