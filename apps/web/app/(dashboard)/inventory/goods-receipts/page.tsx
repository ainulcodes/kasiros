'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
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
import { Badge } from '@/components/ui/badge';

type Warehouse = { id: string; code: string; name: string };
type Ingredient = { id: string; sku: string; name: string };
type GRN = {
  id: string;
  referenceNo: string | null;
  supplierName: string | null;
  terms: string;
  subtotal: string;
  ppnAmount: string;
  total: string;
  journalId: string | null;
  receivedAt: string;
};
type Line = {
  ingredient_id: string;
  warehouse_id: string;
  qty: string;
  unit_cost: string;
  expiry_date: string;
  supplier_lot_no: string;
};

const emptyLine = (): Line => ({
  ingredient_id: '', warehouse_id: '', qty: '', unit_cost: '',
  expiry_date: '', supplier_lot_no: ''
});

export default function GoodsReceiptsPage() {
  const { token } = useAuth();
  const list = useApi<{ data: GRN[] }>(token ? '/v1/inventory/goods-receipts' : null);
  const warehouses = useApi<{ data: Warehouse[] }>(token ? '/v1/inventory/warehouses' : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);

  const [supplier, setSupplier] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [terms, setTerms] = useState<'cod' | 'net'>('cod');
  const [ppnPct, setPpnPct] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const subtotal = useMemo(
    () => lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0),
    [lines]
  );
  const ppn = subtotal * (Number(ppnPct) / 100 || 0);
  const total = subtotal + ppn;

  function setLine(idx: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function onSubmit() {
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/inventory/goods-receipts', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          supplier_name: supplier || undefined,
          reference_no: referenceNo || undefined,
          terms,
          ppn_pct: ppnPct || '0',
          notes: notes || undefined,
          lines: lines.map((l) => ({
            ingredient_id: l.ingredient_id,
            warehouse_id: l.warehouse_id,
            qty: l.qty,
            unit_cost: l.unit_cost,
            expiry_date: l.expiry_date || undefined,
            supplier_lot_no: l.supplier_lot_no || undefined
          }))
        }
      });
      setSupplier('');
      setReferenceNo('');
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

  const grns = list.data?.data ?? [];
  const validLines = lines.filter(
    (l) => l.ingredient_id && l.warehouse_id && Number(l.qty) > 0 && Number(l.unit_cost) >= 0
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Goods Receipts</h1>
        <p className="text-sm text-muted-foreground">
          Receive stock from a supplier. Posts a balanced purchase journal (Dr Persediaan + Dr PPN
          Masukan; Cr Hutang/Kas) and recomputes weighted-average cost per ingredient.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Receive stock</CardTitle>
          <CardDescription>One receipt per supplier delivery. No PO matching in this MVP.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_180px_140px_140px]">
            <div className="space-y-1.5">
              <Label htmlFor="g-supplier">Supplier</Label>
              <Input
                id="g-supplier"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                placeholder="PT Susu"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-ref">Reference no</Label>
              <Input
                id="g-ref"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="INV-12345"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-terms">Terms</Label>
              <select
                id="g-terms"
                value={terms}
                onChange={(e) => setTerms(e.target.value as 'cod' | 'net')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="cod">COD (cash)</option>
                <option value="net">Net (AP)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-ppn">PPN %</Label>
              <Input
                id="g-ppn"
                inputMode="decimal"
                value={ppnPct}
                onChange={(e) => setPpnPct(e.target.value)}
              />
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
              <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1fr_120px_140px_36px]">
                <select
                  value={l.ingredient_id}
                  onChange={(e) => setLine(idx, { ingredient_id: e.target.value })}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Ingredient…</option>
                  {(ingredients.data?.data ?? []).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku} — {i.name}
                    </option>
                  ))}
                </select>
                <select
                  value={l.warehouse_id}
                  onChange={(e) => setLine(idx, { warehouse_id: e.target.value })}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Warehouse…</option>
                  {(warehouses.data?.data ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
                <Input
                  inputMode="decimal"
                  placeholder="Qty"
                  value={l.qty}
                  onChange={(e) => setLine(idx, { qty: e.target.value })}
                />
                <Input
                  inputMode="decimal"
                  placeholder="Unit cost"
                  value={l.unit_cost}
                  onChange={(e) => setLine(idx, { unit_cost: e.target.value })}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)))}
                  disabled={lines.length <= 1}
                  title="Remove line"
                >
                  <X className="h-4 w-4" />
                </Button>
                {/* Optional batch fields — drive FEFO. Span the whole sub-row. */}
                <div className="grid gap-2 sm:col-span-5 sm:grid-cols-[180px_1fr]">
                  <Input
                    type="date"
                    title="Expiry date (drives FEFO ordering)"
                    value={l.expiry_date}
                    onChange={(e) => setLine(idx, { expiry_date: e.target.value })}
                  />
                  <Input
                    placeholder="Supplier lot no. (optional)"
                    value={l.supplier_lot_no}
                    onChange={(e) => setLine(idx, { supplier_lot_no: e.target.value })}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="g-notes">Notes</Label>
            <Input id="g-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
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

          <div className="flex justify-end">
            <Button onClick={onSubmit} disabled={submitting || validLines.length === 0}>
              {submitting ? 'Posting…' : `Receive ${formatIdr(total)}`}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent receipts</CardTitle>
          <CardDescription>{grns.length} total</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead className="text-right">Subtotal</TableHead>
                <TableHead className="text-right">PPN</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Journal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {grns.map((g) => (
                <TableRow key={g.id}>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(g.receivedAt).toLocaleString('id-ID')}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{g.referenceNo ?? '—'}</TableCell>
                  <TableCell>{g.supplierName ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{g.terms}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(g.subtotal)}</TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(g.ppnAmount)}</TableCell>
                  <TableCell className="text-right font-mono font-medium">{formatIdr(g.total)}</TableCell>
                  <TableCell className="text-xs">
                    {g.journalId ? (
                      <Link
                        href={`/finance/journals`}
                        className="font-mono text-muted-foreground hover:text-foreground hover:underline"
                      >
                        {g.journalId.slice(-8)}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {grns.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground">
                    No receipts yet.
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
