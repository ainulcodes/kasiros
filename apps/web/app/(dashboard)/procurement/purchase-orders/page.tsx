'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Supplier = { id: string; name: string; defaultCurrency: string };
type Ingredient = { id: string; sku: string; name: string };
type PO = {
  id: string;
  supplierId: string;
  code: string;
  status: 'draft' | 'submitted' | 'approved' | 'partially_received' | 'fully_received' | 'cancelled';
  orderedAt: string;
  expectedAt: string | null;
  currency: string;
  total: string;
};
type Line = { ingredient_id: string; qty_ordered: string; unit_cost: string; notes: string };

const emptyLine = (): Line => ({ ingredient_id: '', qty_ordered: '', unit_cost: '', notes: '' });

const STATUS_STYLE: Record<PO['status'], string> = {
  draft:              'border-zinc-300 bg-zinc-50 text-zinc-700',
  submitted:          'border-blue-300 bg-blue-50 text-blue-800',
  approved:           'border-green-300 bg-green-50 text-green-800',
  partially_received: 'border-amber-300 bg-amber-50 text-amber-800',
  fully_received:     'border-emerald-300 bg-emerald-50 text-emerald-800',
  cancelled:          'border-rose-300 bg-rose-50 text-rose-700'
};

export default function PurchaseOrdersPage() {
  const { token } = useAuth();
  const list = useApi<{ data: PO[] }>(token ? '/v1/procurement/purchase-orders' : null);
  const suppliers = useApi<{ data: Supplier[] }>(token ? '/v1/procurement/suppliers' : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);

  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [expectedAt, setExpectedAt] = useState('');
  const [ppnPct, setPpnPct] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const subtotal = useMemo(
    () => lines.reduce((s, l) => s + (Number(l.qty_ordered) || 0) * (Number(l.unit_cost) || 0), 0),
    [lines]
  );
  const ppn = subtotal * (Number(ppnPct) / 100 || 0);
  const total = subtotal + ppn;

  function setLine(idx: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function onCreate() {
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/procurement/purchase-orders', {
        method: 'POST', token: token ?? undefined,
        body: {
          supplier_id: supplierId,
          expected_at: expectedAt || undefined,
          ppn_pct: ppnPct || '0',
          notes: notes || undefined,
          lines: lines.filter((l) => l.ingredient_id && Number(l.qty_ordered) > 0)
        }
      });
      setCreateOpen(false);
      setSupplierId('');
      setExpectedAt('');
      setNotes('');
      setLines([emptyLine()]);
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const supplierById = new Map((suppliers.data?.data ?? []).map((s) => [s.id, s]));
  const pos = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Purchase Orders</h1>
          <p className="text-sm text-muted-foreground">
            Create a PO, approve it, then receive against it in Inventory → Goods Receipts. The PO header
            tracks qty_received and flips to <code className="text-xs">partially_received</code> /
            <code className="text-xs">fully_received</code> automatically.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" /> New PO
        </Button>
      </div>

      {createOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Create purchase order</CardTitle>
            <CardDescription>Starts as <em>draft</em>. Submit and approve before receiving.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_180px_140px]">
              <div className="space-y-1.5">
                <Label htmlFor="p-sup">Supplier *</Label>
                <select
                  id="p-sup"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Select…</option>
                  {(suppliers.data?.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-exp">Expected by</Label>
                <Input id="p-exp" type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-ppn">PPN %</Label>
                <Input id="p-ppn" inputMode="decimal" value={ppnPct} onChange={(e) => setPpnPct(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Lines</Label>
                <Button type="button" variant="outline" size="sm" onClick={() => setLines((p) => [...p, emptyLine()])}>
                  <Plus className="mr-2 h-4 w-4" /> Add line
                </Button>
              </div>
              {lines.map((l, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_120px_140px_1fr_36px]">
                  <select
                    value={l.ingredient_id}
                    onChange={(e) => setLine(idx, { ingredient_id: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Ingredient…</option>
                    {(ingredients.data?.data ?? []).map((i) => (
                      <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
                    ))}
                  </select>
                  <Input inputMode="decimal" placeholder="Qty" value={l.qty_ordered} onChange={(e) => setLine(idx, { qty_ordered: e.target.value })} />
                  <Input inputMode="decimal" placeholder="Unit cost" value={l.unit_cost} onChange={(e) => setLine(idx, { unit_cost: e.target.value })} />
                  <Input placeholder="Notes" value={l.notes} onChange={(e) => setLine(idx, { notes: e.target.value })} />
                  <Button
                    type="button" variant="outline" size="icon"
                    onClick={() => setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)))}
                    disabled={lines.length <= 1}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="grid gap-3 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-3">
              <div>
                <div className="text-xs text-muted-foreground">Subtotal</div>
                <div className="font-mono font-semibold">{formatIdr(subtotal)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">PPN ({ppnPct}%)</div>
                <div className="font-mono">{formatIdr(ppn)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Total</div>
                <div className="font-mono text-lg font-semibold">{formatIdr(total)}</div>
              </div>
            </div>

            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button onClick={onCreate} disabled={!supplierId || submitting}>
                {submitting ? 'Creating…' : 'Create as draft'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All purchase orders ({pos.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Ordered</TableHead>
                <TableHead>Expected</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pos.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link href={`/procurement/purchase-orders/${p.id}`} className="font-mono text-xs hover:underline">
                      {p.code}
                    </Link>
                  </TableCell>
                  <TableCell>{supplierById.get(p.supplierId)?.name ?? p.supplierId.slice(-8)}</TableCell>
                  <TableCell>
                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${STATUS_STYLE[p.status]}`}>
                      {p.status}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(p.orderedAt).toLocaleDateString('id-ID')}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.expectedAt ? new Date(p.expectedAt).toLocaleDateString('id-ID') : '—'}
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(p.total)}</TableCell>
                </TableRow>
              ))}
              {pos.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    No purchase orders yet.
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
