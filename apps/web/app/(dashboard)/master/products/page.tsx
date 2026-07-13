'use client';

import { FormEvent, useState } from 'react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Search } from 'lucide-react';

type Product = {
  id: string;
  sku: string;
  name: string;
  basePrice: string;
  status: string;
  createdAt: string;
};

export default function ProductsPage() {
  const { token } = useAuth();
  const [q, setQ] = useState('');
  const list = useApi<{ data: Product[] }>(
    token ? '/v1/master/products' : null,
    { search: { q } }
  );

  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    setErr(null);
    try {
      await apiCall('/v1/master/products', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          name: name.trim(),
          sku: sku.trim() || undefined,
          base_price: price.trim() || '0'
        }
      });
      setName('');
      setSku('');
      setPrice('');
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const products = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Master Barang — Products</h1>
        <p className="text-sm text-muted-foreground">
          Catalog of saleable products. Searches use Postgres full-text search across name, SKU, alias, and tags.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add product</CardTitle>
          <CardDescription>
            New rows ship with the seeded default department, category, unit, and tax class.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[1fr_140px_140px_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="p-name">Name</Label>
              <Input id="p-name" required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-sku">SKU</Label>
              <Input
                id="p-sku"
                placeholder="auto"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-price">Base price (IDR)</Label>
              <Input
                id="p-price"
                inputMode="decimal"
                placeholder="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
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
          <div className="flex items-end justify-between gap-4">
            <div>
              <CardTitle className="text-base">All products</CardTitle>
              <CardDescription>
                {list.loading
                  ? 'Loading…'
                  : `${products.length} result${products.length === 1 ? '' : 's'}`}
              </CardDescription>
            </div>
            <div className="relative w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by name or SKU…"
                className="pl-9"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="text-right">Base price</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => (
                <TableRow
                  key={p.id}
                  className="cursor-pointer"
                  onClick={() => (window.location.href = `/master/products/${p.id}`)}
                >
                  <TableCell className="font-mono text-xs">{p.sku}</TableCell>
                  <TableCell>{p.name}</TableCell>
                  <TableCell className="text-right font-medium">
                    {formatIdr(p.basePrice)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={p.status === 'active' ? 'secondary' : 'outline'}>
                      {p.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {products.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                    No products yet — add one above.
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
