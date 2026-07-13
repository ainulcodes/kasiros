'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Product = { id: string; sku: string; name: string };
type Ingredient = { id: string; sku: string; name: string; stockUnitId: string };
type Unit = { id: string; code: string; name: string };
type Recipe = {
  id: string;
  productId: string | null;
  yieldQty: string;
  yieldUnitId: string;
  status: string;
  effectiveFrom: string;
};

type FormLine = { ingredient_id: string; qty: string; unit_id: string; waste_factor_pct: string };

export default function RecipesPage() {
  const { token } = useAuth();
  const products = useApi<{ data: Product[] }>(token ? '/v1/master/products' : null);
  const ingredients = useApi<{ data: Ingredient[] }>(token ? '/v1/inventory/ingredients' : null);
  const units = useApi<{ data: Unit[] }>(token ? '/v1/master/units' : null);
  const recipes = useApi<{ data: Recipe[] }>(token ? '/v1/inventory/recipes' : null);

  const productById = new Map((products.data?.data ?? []).map((p) => [p.id, p]));
  const unitById = new Map((units.data?.data ?? []).map((u) => [u.id, u]));
  const gramUnit = (units.data?.data ?? []).find((u) => u.code === 'g');

  const [productId, setProductId] = useState('');
  const [yieldUnitId, setYieldUnitId] = useState('');
  const [lines, setLines] = useState<FormLine[]>([
    { ingredient_id: '', qty: '', unit_id: '', waste_factor_pct: '0' }
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Auto-default yield unit + line units to grams when units load.
  useEffect(() => {
    if (gramUnit && !yieldUnitId) setYieldUnitId(gramUnit.id);
    if (gramUnit) {
      setLines((prev) =>
        prev.map((l) => (l.unit_id ? l : { ...l, unit_id: gramUnit.id }))
      );
    }
  }, [gramUnit?.id]);

  function addLine() {
    setLines((prev) => [
      ...prev,
      { ingredient_id: '', qty: '', unit_id: gramUnit?.id ?? '', waste_factor_pct: '0' }
    ]);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateLine(idx: number, patch: Partial<FormLine>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!productId || !yieldUnitId) return;
    const cleaned = lines.filter((l) => l.ingredient_id && Number(l.qty) > 0 && l.unit_id);
    if (cleaned.length === 0) {
      setErr('Add at least one ingredient with a positive qty');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/inventory/recipes', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          product_id: productId,
          yield_qty: '1',
          yield_unit_id: yieldUnitId,
          ingredients: cleaned.map((l) => ({
            ingredient_id: l.ingredient_id,
            qty: l.qty,
            unit_id: l.unit_id,
            waste_factor_pct: l.waste_factor_pct || '0'
          }))
        }
      });
      setProductId('');
      setLines([{ ingredient_id: '', qty: '', unit_id: gramUnit?.id ?? '', waste_factor_pct: '0' }]);
      recipes.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const recipeList = recipes.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Recipes</h1>
        <p className="text-sm text-muted-foreground">
          Single-level recipes link a saleable product to its ingredient breakdown.
          POS commit explodes the recipe and decrements stock automatically.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New recipe</CardTitle>
          <CardDescription>One recipe per product (sprint 8 will add multi-level BOM).</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="r-product">Product</Label>
                <select
                  id="r-product"
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  required
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">Select product…</option>
                  {(products.data?.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="r-yield">Yield unit</Label>
                <select
                  id="r-yield"
                  value={yieldUnitId}
                  onChange={(e) => setYieldUnitId(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {(units.data?.data ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code} — {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Ingredients</Label>
              {lines.map((l, idx) => (
                <div
                  key={idx}
                  className="grid items-end gap-2 sm:grid-cols-[1fr_120px_120px_100px_40px]"
                >
                  <select
                    value={l.ingredient_id}
                    onChange={(e) => updateLine(idx, { ingredient_id: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    required
                  >
                    <option value="">Ingredient…</option>
                    {(ingredients.data?.data ?? []).map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.sku})
                      </option>
                    ))}
                  </select>
                  <Input
                    inputMode="decimal"
                    placeholder="Qty"
                    value={l.qty}
                    onChange={(e) => updateLine(idx, { qty: e.target.value })}
                    required
                  />
                  <select
                    value={l.unit_id}
                    onChange={(e) => updateLine(idx, { unit_id: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    required
                  >
                    {(units.data?.data ?? []).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code}
                      </option>
                    ))}
                  </select>
                  <Input
                    inputMode="decimal"
                    placeholder="Waste %"
                    value={l.waste_factor_pct}
                    onChange={(e) => updateLine(idx, { waste_factor_pct: e.target.value })}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => removeLine(idx)}
                    disabled={lines.length === 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={addLine}>
                <Plus className="mr-1 h-3 w-3" /> Add ingredient
              </Button>
            </div>

            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving…' : 'Save recipe'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All recipes</CardTitle>
          <CardDescription>{recipeList.length} active</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Yield</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Effective from</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recipeList.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.productId ? productById.get(r.productId)?.name ?? r.productId : '—'}</TableCell>
                  <TableCell>
                    {r.yieldQty} {unitById.get(r.yieldUnitId)?.code ?? ''}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{r.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(r.effectiveFrom).toLocaleDateString('id-ID')}
                  </TableCell>
                </TableRow>
              ))}
              {recipeList.length === 0 && !recipes.loading && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                    No recipes yet.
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
