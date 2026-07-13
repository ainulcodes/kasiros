'use client';

import Link from 'next/link';
import { FormEvent, use, useState } from 'react';
import { ArrowLeft, Plus, Sparkles } from 'lucide-react';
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

const VARIANT_LIMIT = 256;

type AttributeValue = {
  id: string;
  name: string;
  priceModifier: string;
  isDefault: boolean;
  isActive: boolean;
};

type AttributeGroup = {
  id: string;
  name: string;
  isRequired: boolean;
  isMultiSelect: boolean;
  values: AttributeValue[];
};

type Variant = {
  id: string;
  sku: string;
  name: string;
  priceOverride: string | null;
  status: string;
  attrSignature: string | null;
};

type Product = {
  id: string;
  sku: string;
  name: string;
  basePrice: string;
  status: string;
  attribute_groups: AttributeGroup[];
  variants: Variant[];
};

export default function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { token } = useAuth();
  const detail = useApi<{ data: Product }>(token ? `/v1/master/products/${id}` : null);

  const [groupName, setGroupName] = useState('');
  const [valuesText, setValuesText] = useState('');
  const [groupSubmitting, setGroupSubmitting] = useState(false);
  const [genSubmitting, setGenSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const product = detail.data?.data;
  if (!product) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {detail.loading ? 'Loading…' : 'Product not found'}
      </div>
    );
  }

  // Cartesian preview: |g1.values| × |g2.values| × ... (only counting active values)
  const preview = product.attribute_groups.reduce(
    (acc, g) => acc * Math.max(0, g.values.filter((v) => v.isActive).length),
    product.attribute_groups.length === 0 ? 0 : 1
  );
  const overLimit = preview > VARIANT_LIMIT;

  async function onAddGroup(e: FormEvent) {
    e.preventDefault();
    const values = valuesText
      .split(/[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean);
    if (!groupName.trim() || values.length === 0) {
      setErr('Group name and at least one value are required');
      return;
    }
    setGroupSubmitting(true);
    setErr(null);
    setInfo(null);
    try {
      await apiCall(`/v1/master/products/${id}/attribute-groups`, {
        method: 'POST',
        token: token ?? undefined,
        body: {
          name: groupName.trim(),
          values: values.map((v) => ({ name: v }))
        }
      });
      setGroupName('');
      setValuesText('');
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setGroupSubmitting(false);
    }
  }

  async function onGenerate() {
    if (!product || product.attribute_groups.length === 0) return;
    setGenSubmitting(true);
    setErr(null);
    setInfo(null);
    try {
      const groups = product.attribute_groups.map((g) => ({
        group_id: g.id,
        value_ids: g.values.filter((v) => v.isActive).map((v) => v.id)
      }));
      const res = await apiCall<{ data: { created: number; skipped: number; variants: Variant[] } }>(
        `/v1/master/products/${id}/variants/generate`,
        { method: 'POST', token: token ?? undefined, body: { groups } }
      );
      setInfo(
        `Generated ${res.data.created} new variant(s); ${res.data.skipped} already existed.`
      );
      detail.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setGenSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/master/products"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" /> All products
        </Link>
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{product.name}</h1>
          <span className="font-mono text-xs text-muted-foreground">{product.sku}</span>
          <Badge variant={product.status === 'active' ? 'secondary' : 'outline'}>
            {product.status}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">Base price {formatIdr(product.basePrice)}</p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-end justify-between">
            <div>
              <CardTitle className="text-base">Attribute groups</CardTitle>
              <CardDescription>
                Each group defines an axis (Size, Temperature, Sweetness, …). The variant generator
                takes the cartesian product of all groups&apos; values, capped at 256 per product
                (TECHNICAL_DESIGN §7.1).
              </CardDescription>
            </div>
            <Badge variant={overLimit ? 'destructive' : 'muted'} className="font-mono">
              cartesian = {preview}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {product.attribute_groups.length === 0 ? (
            <p className="rounded-md border bg-muted/30 p-4 text-center text-sm text-muted-foreground">
              No attribute groups yet — add one below.
            </p>
          ) : (
            <div className="space-y-3">
              {product.attribute_groups.map((g) => (
                <div key={g.id} className="rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-medium">{g.name}</span>{' '}
                      <span className="text-xs text-muted-foreground">
                        {g.values.length} value(s) ·{' '}
                        {g.isRequired ? 'required' : 'optional'}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {g.values.map((v) => (
                      <span
                        key={v.id}
                        className="rounded-md border bg-background px-2 py-0.5 text-xs"
                      >
                        {v.name}
                        {Number(v.priceModifier) > 0 && (
                          <span className="ml-1 text-muted-foreground">
                            (+{formatIdr(v.priceModifier)})
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={onAddGroup} className="mt-4 grid gap-3 sm:grid-cols-[1fr_2fr_120px]">
            <div className="space-y-1.5">
              <Label htmlFor="g-name">Group name</Label>
              <Input
                id="g-name"
                placeholder="e.g. Size"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-values">Values</Label>
              <Input
                id="g-values"
                placeholder="Comma-separated, e.g. Small, Medium, Large"
                value={valuesText}
                onChange={(e) => setValuesText(e.target.value)}
                required
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={groupSubmitting}>
                <Plus className="mr-1 h-3 w-3" /> {groupSubmitting ? '…' : 'Add group'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-end justify-between">
            <div>
              <CardTitle className="text-base">Variants</CardTitle>
              <CardDescription>
                {product.variants.length} variant(s). Re-running the generator is idempotent: only
                missing combos are added.
              </CardDescription>
            </div>
            <Button
              onClick={onGenerate}
              disabled={
                genSubmitting ||
                product.attribute_groups.length === 0 ||
                preview === 0 ||
                overLimit
              }
            >
              <Sparkles className="mr-2 h-4 w-4" />
              {genSubmitting ? 'Generating…' : `Generate ${preview} variants`}
            </Button>
          </div>
          {info && <p className="mt-2 rounded-md bg-secondary p-2 text-sm">{info}</p>}
          {err && <p className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
          {overLimit && (
            <p className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              Cartesian {preview} exceeds the 256-variant cap — split this into separate products
              (TECHNICAL_DESIGN §7.1).
            </p>
          )}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Variant</TableHead>
                <TableHead className="text-right">Price override</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="font-mono text-xs">Signature</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {product.variants.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="font-mono text-xs">{v.sku}</TableCell>
                  <TableCell>{v.name}</TableCell>
                  <TableCell className="text-right">
                    {v.priceOverride ? formatIdr(v.priceOverride) : '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={v.status === 'active' ? 'secondary' : 'outline'}>
                      {v.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[10px] text-muted-foreground">
                    {v.attrSignature ? `${v.attrSignature.slice(0, 12)}…` : '—'}
                  </TableCell>
                </TableRow>
              ))}
              {product.variants.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                    No variants yet — add attribute groups, then click <em>Generate</em>.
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
