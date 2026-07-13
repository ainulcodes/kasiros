'use client';

import { FormEvent, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Warehouse = { id: string; code: string; name: string };
type Ingredient = { id: string; sku: string; name: string };
type Movement = {
  id: string;
  warehouseId: string;
  ingredientId: string;
  movementType: string;
  qtyChange: string;
  unitCost: string | null;
  referenceType: string;
  occurredAt: string;
  performedBy: string;
  notes: string | null;
};

const MOVEMENT_TYPES = [
  { value: 'opening',    label: 'Opening stock',     hint: 'Initial inventory at go-live' },
  { value: 'in_manual',  label: 'Manual receipt (+)',hint: 'Goods received outside a PO' },
  { value: 'out_manual', label: 'Manual issue (−)',  hint: 'Internal use, samples, comp' },
  { value: 'adj_plus',   label: 'Adjustment +',      hint: 'Found stock during opname' },
  { value: 'adj_minus',  label: 'Adjustment −',      hint: 'Lost / damaged' }
] as const;

// All movement types that can appear in the ledger. Manual entry types live in
// MOVEMENT_TYPES above; these include the auto-fired POS types (out_sale,
// in_return_customer) plus production/transfer slots reserved for later sprints.
const FILTER_TYPES = [
  { value: 'opening',            label: 'Opening',     tone: 'in'  },
  { value: 'in_manual',          label: 'Receipt (+)', tone: 'in'  },
  { value: 'in_return_customer', label: 'Return (+)',  tone: 'in'  },
  { value: 'adj_plus',           label: 'Adj +',       tone: 'in'  },
  { value: 'out_sale',           label: 'Sale (−)',    tone: 'out' },
  { value: 'out_manual',         label: 'Issue (−)',   tone: 'out' },
  { value: 'adj_minus',          label: 'Adj −',       tone: 'out' }
] as const;

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function nDaysAgoISO(n: number) {
  return new Date(Date.now() - n * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

export default function MovementsPage() {
  const { token } = useAuth();

  // Filter state for the ledger view.
  const [filterWarehouseId, setFilterWarehouseId] = useState('');
  const [filterIngredientId, setFilterIngredientId] = useState('');
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [filterFrom, setFilterFrom] = useState(nDaysAgoISO(7));
  const [filterTo, setFilterTo] = useState(todayISO());

  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);
  const movements = useApi<{ data: Movement[] }>(
    token ? '/v1/inventory/stock-movements' : null,
    {
      search: {
        warehouse_id: filterWarehouseId || undefined,
        ingredient_id: filterIngredientId || undefined,
        types: filterTypes.length > 0 ? filterTypes.join(',') : undefined,
        from: filterFrom || undefined,
        to: filterTo || undefined
      }
    }
  );

  function toggleType(t: string) {
    setFilterTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  }

  function clearFilters() {
    setFilterWarehouseId('');
    setFilterIngredientId('');
    setFilterTypes([]);
    setFilterFrom(nDaysAgoISO(7));
    setFilterTo(todayISO());
  }

  const filtersActive =
    filterWarehouseId !== '' ||
    filterIngredientId !== '' ||
    filterTypes.length > 0 ||
    filterFrom !== nDaysAgoISO(7) ||
    filterTo !== todayISO();

  const [warehouseId, setWarehouseId] = useState('');
  const [ingredientId, setIngredientId] = useState('');
  const [movementType, setMovementType] = useState('opening');
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!warehouseId || !ingredientId || !qty) return;
    setSubmitting(true);
    setErr(null);
    setInfo(null);
    try {
      // Convention: positive qty for IN-flavoured types, negative for OUT.
      const sign =
        movementType === 'out_manual' || movementType === 'adj_minus' ? '-' : '';
      const qtyChange = `${sign}${qty}`;
      await apiCall('/v1/inventory/stock-movements', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          warehouse_id: warehouseId,
          ingredient_id: ingredientId,
          movement_type: movementType,
          qty_change: qtyChange,
          unit_cost: unitCost || undefined,
          notes: notes || undefined
        }
      });
      setQty('');
      setUnitCost('');
      setNotes('');
      setInfo(`Movement recorded: ${qtyChange} (${movementType})`);
      movements.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const whList = warehouses.data?.data ?? [];
  const ingList = ingredients.data?.data ?? [];
  const moveList = movements.data?.data ?? [];
  const whById = new Map(whList.map((w) => [w.id, w]));
  const ingById = new Map(ingList.map((i) => [i.id, i]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Stock movements</h1>
        <p className="text-sm text-muted-foreground">
          Append-only ledger. Every entry updates the materialised balance in the
          same Postgres transaction (TECHNICAL_DESIGN §8.1).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Record a movement</CardTitle>
          <CardDescription>
            Use <span className="font-medium">Opening stock</span> for go-live;{' '}
            <span className="font-medium">Adjustment +/−</span> for opname variances.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-[1fr_1fr_180px_140px_140px_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="m-wh">Warehouse</Label>
              <select
                id="m-wh"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select…</option>
                {whList.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-ing">Ingredient</Label>
              <select
                id="m-ing"
                value={ingredientId}
                onChange={(e) => setIngredientId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Select…</option>
                {ingList.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.sku})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-type">Type</Label>
              <select
                id="m-type"
                value={movementType}
                onChange={(e) => setMovementType(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {MOVEMENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-qty">Qty</Label>
              <Input
                id="m-qty"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                required
                placeholder="positive number"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="m-cost">Unit cost</Label>
              <Input
                id="m-cost"
                inputMode="decimal"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                placeholder="optional"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Saving…' : 'Record'}
              </Button>
            </div>
            <div className="col-span-full space-y-1.5">
              <Label htmlFor="m-notes">Notes</Label>
              <Input
                id="m-notes"
                placeholder="optional — reason, supplier ref, etc."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            {info && (
              <p className="col-span-full rounded-md bg-secondary p-2 text-sm">{info}</p>
            )}
            {err && (
              <p className="col-span-full rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-end justify-between gap-4">
            <div>
              <CardTitle className="text-base">Ledger</CardTitle>
              <CardDescription>
                {movements.loading
                  ? 'Loading…'
                  : `${moveList.length} row${moveList.length === 1 ? '' : 's'}`}
                {filtersActive && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="ml-2 text-xs underline-offset-2 hover:underline"
                  >
                    clear filters
                  </button>
                )}
              </CardDescription>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_140px_140px]">
            <select
              value={filterWarehouseId}
              onChange={(e) => setFilterWarehouseId(e.target.value)}
              className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">All warehouses</option>
              {whList.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
            <select
              value={filterIngredientId}
              onChange={(e) => setFilterIngredientId(e.target.value)}
              className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">All ingredients</option>
              {ingList.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.sku})
                </option>
              ))}
            </select>
            <Input
              type="date"
              value={filterFrom}
              onChange={(e) => setFilterFrom(e.target.value)}
              className="h-9"
              aria-label="From date"
            />
            <Input
              type="date"
              value={filterTo}
              onChange={(e) => setFilterTo(e.target.value)}
              className="h-9"
              aria-label="To date"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {FILTER_TYPES.map((t) => {
              const on = filterTypes.includes(t.value);
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => toggleType(t.value)}
                  className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                    on
                      ? t.tone === 'in'
                        ? 'border-green-500 bg-green-50 text-green-800'
                        : 'border-red-500 bg-red-50 text-red-800'
                      : 'bg-background hover:bg-accent'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Ingredient</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {moveList.map((m) => {
                const ing = ingById.get(m.ingredientId);
                const wh = whById.get(m.warehouseId);
                const positive = !m.qtyChange.startsWith('-');
                return (
                  <TableRow key={m.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(m.occurredAt).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={positive ? 'secondary' : 'outline'}
                        className="gap-1 font-mono text-[10px]"
                      >
                        {positive ? (
                          <ArrowDownToLine className="h-3 w-3" />
                        ) : (
                          <ArrowUpFromLine className="h-3 w-3" />
                        )}
                        {m.movementType}
                      </Badge>
                    </TableCell>
                    <TableCell>{ing?.name ?? m.ingredientId}</TableCell>
                    <TableCell>{wh?.code ?? m.warehouseId}</TableCell>
                    <TableCell
                      className={`text-right font-mono ${positive ? 'text-foreground' : 'text-destructive'}`}
                    >
                      {Number(m.qtyChange).toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {m.referenceType}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                      {m.notes ?? '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
              {moveList.length === 0 && !movements.loading && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    {filtersActive
                      ? 'No movements match the current filters.'
                      : 'No movements yet — record an opening stock entry above.'}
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
