'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type Supplier = {
  id: string;
  code: string | null;
  name: string;
  npwp: string | null;
  isPkp: boolean;
  address: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  paymentTermsDays: number;
  defaultCurrency: string;
  status: string;
};

type FormState = {
  id: string | null;
  code: string;
  name: string;
  npwp: string;
  isPkp: boolean;
  address: string;
  contactName: string;
  phone: string;
  email: string;
  paymentTermsDays: string;
};

const emptyForm = (): FormState => ({
  id: null, code: '', name: '', npwp: '', isPkp: false,
  address: '', contactName: '', phone: '', email: '', paymentTermsDays: '0'
});

export default function SuppliersPage() {
  const { token } = useAuth();
  const [search, setSearch] = useState('');
  const params = useMemo(() => (search.trim() ? { q: search.trim() } : undefined), [search]);
  const list = useApi<{ data: Supplier[] }>(token ? '/v1/procurement/suppliers' : null, { search: params });

  const [form, setForm] = useState<FormState>(emptyForm());
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function startCreate() { setForm(emptyForm()); setErr(null); setOpen(true); }
  function startEdit(s: Supplier) {
    setForm({
      id: s.id, code: s.code ?? '', name: s.name,
      npwp: s.npwp ?? '', isPkp: s.isPkp,
      address: s.address ?? '', contactName: s.contactName ?? '',
      phone: s.phone ?? '', email: s.email ?? '',
      paymentTermsDays: String(s.paymentTermsDays)
    });
    setErr(null); setOpen(true);
  }

  async function onSave() {
    if (!form.name.trim()) { setErr('Name is required'); return; }
    setSubmitting(true); setErr(null);
    try {
      const body = {
        code: form.code || undefined,
        name: form.name,
        npwp: form.npwp || undefined,
        is_pkp: form.isPkp,
        address: form.address || undefined,
        contact_name: form.contactName || undefined,
        phone: form.phone || undefined,
        email: form.email || undefined,
        payment_terms_days: Number(form.paymentTermsDays) || 0
      };
      if (form.id) {
        await apiCall(`/v1/procurement/suppliers/${form.id}`, {
          method: 'PATCH', token: token ?? undefined, body
        });
      } else {
        await apiCall('/v1/procurement/suppliers', { method: 'POST', token: token ?? undefined, body });
      }
      setOpen(false); setForm(emptyForm()); list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally { setSubmitting(false); }
  }

  async function onDelete(s: Supplier) {
    if (!confirm(`Delete supplier "${s.name}"? Past POs and GRNs stay attached.`)) return;
    try {
      await apiCall(`/v1/procurement/suppliers/${s.id}`, { method: 'DELETE', token: token ?? undefined });
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      alert(`${e.code ?? 'ERROR'}: ${e.message}`);
    }
  }

  const suppliers = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Suppliers</h1>
          <p className="text-sm text-muted-foreground">
            Supplier master for procurement. PKP flag means the supplier is registered for VAT —
            their invoices will carry PPN masukan.
          </p>
        </div>
        <Button onClick={startCreate}>
          <Plus className="mr-2 h-4 w-4" /> New supplier
        </Button>
      </div>

      {open && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{form.id ? 'Edit supplier' : 'New supplier'}</CardTitle>
            <CardDescription>
              Payment terms in days: 0 = COD (cash on delivery); 30 = net-30 etc.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="s-name">Name *</Label>
                <Input id="s-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-code">Internal code</Label>
                <Input id="s-code" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="SUP-001" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-npwp">NPWP</Label>
                <Input id="s-npwp" value={form.npwp} onChange={(e) => setForm((f) => ({ ...f, npwp: e.target.value }))} placeholder="01.234.567.8-901.000" />
              </div>
              <div className="flex items-end">
                <label className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={form.isPkp}
                    onChange={(e) => setForm((f) => ({ ...f, isPkp: e.target.checked }))}
                    className="h-4 w-4"
                  />
                  PKP (registered for VAT)
                </label>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-contact">Contact name</Label>
                <Input id="s-contact" value={form.contactName} onChange={(e) => setForm((f) => ({ ...f, contactName: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-pt">Payment terms (days)</Label>
                <Input id="s-pt" inputMode="numeric" value={form.paymentTermsDays} onChange={(e) => setForm((f) => ({ ...f, paymentTermsDays: e.target.value }))} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="s-addr">Address</Label>
                <Input id="s-addr" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-phone">Phone</Label>
                <Input id="s-phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-email">Email</Label>
                <Input id="s-email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </div>
            </div>
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
              <Button onClick={onSave} disabled={submitting}>
                {submitting ? 'Saving…' : form.id ? 'Save changes' : 'Create supplier'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">All suppliers</CardTitle>
            <CardDescription>{suppliers.length} total</CardDescription>
          </div>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or code…"
            className="w-64"
          />
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>NPWP</TableHead>
                <TableHead>PKP</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="font-mono text-xs">{s.code ?? '—'}</TableCell>
                  <TableCell className="font-mono text-xs">{s.npwp ?? '—'}</TableCell>
                  <TableCell>
                    {s.isPkp ? <Badge variant="secondary">PKP</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className="text-xs">
                    {s.paymentTermsDays === 0 ? 'COD' : `NET-${s.paymentTermsDays}`}
                  </TableCell>
                  <TableCell className="text-xs">{s.contactName ?? s.phone ?? '—'}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="icon" title="Edit" onClick={() => startEdit(s)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="outline" size="icon" title="Delete" onClick={() => onDelete(s)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {suppliers.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    {search ? 'No suppliers match this search.' : 'No suppliers yet — click "New supplier" to start.'}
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
