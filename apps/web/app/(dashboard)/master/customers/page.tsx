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

type Customer = {
  id: string;
  code: string | null;
  name: string;
  npwp: string | null;
  isPkp: boolean;
  address: string | null;
  phone: string | null;
  email: string | null;
  status: string;
};

type FormState = {
  id: string | null;        // null = creating, string = editing
  code: string;
  name: string;
  npwp: string;
  isPkp: boolean;
  address: string;
  phone: string;
  email: string;
};

const emptyForm = (): FormState => ({
  id: null,
  code: '',
  name: '',
  npwp: '',
  isPkp: false,
  address: '',
  phone: '',
  email: ''
});

export default function CustomersPage() {
  const { token } = useAuth();
  const [search, setSearch] = useState('');
  const params = useMemo(() => (search.trim() ? { q: search.trim() } : undefined), [search]);
  const list = useApi<{ data: Customer[] }>(token ? '/v1/master/customers' : null, { search: params });

  const [form, setForm] = useState<FormState>(emptyForm());
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function startCreate() {
    setForm(emptyForm());
    setErr(null);
    setOpen(true);
  }
  function startEdit(c: Customer) {
    setForm({
      id: c.id,
      code: c.code ?? '',
      name: c.name,
      npwp: c.npwp ?? '',
      isPkp: c.isPkp,
      address: c.address ?? '',
      phone: c.phone ?? '',
      email: c.email ?? ''
    });
    setErr(null);
    setOpen(true);
  }

  async function onSave() {
    if (!form.name.trim()) {
      setErr('Name is required');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      const body = {
        code: form.code || undefined,
        name: form.name,
        npwp: form.npwp || undefined,
        is_pkp: form.isPkp,
        address: form.address || undefined,
        phone: form.phone || undefined,
        email: form.email || undefined
      };
      if (form.id) {
        await apiCall(`/v1/master/customers/${form.id}`, {
          method: 'PATCH', token: token ?? undefined, body
        });
      } else {
        await apiCall('/v1/master/customers', { method: 'POST', token: token ?? undefined, body });
      }
      setOpen(false);
      setForm(emptyForm());
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function onDelete(c: Customer) {
    if (!confirm(`Delete customer "${c.name}"? Past transactions remain attached but they won't appear in new lookups.`)) {
      return;
    }
    try {
      await apiCall(`/v1/master/customers/${c.id}`, {
        method: 'DELETE', token: token ?? undefined
      });
      list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      alert(`${e.code ?? 'ERROR'}: ${e.message}`);
    }
  }

  const customers = list.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
          <p className="text-sm text-muted-foreground">
            Optional customer master for NPWP / e-Faktur capture, refund attribution, and future loyalty.
            Walk-in cash sales don't need a customer.
          </p>
        </div>
        <Button onClick={startCreate}>
          <Plus className="mr-2 h-4 w-4" /> New customer
        </Button>
      </div>

      {open && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{form.id ? 'Edit customer' : 'New customer'}</CardTitle>
            <CardDescription>
              NPWP is 15 digits (legacy) or 16 digits (NIK-as-NPWP, post-2024). Mark as PKP only if the
              customer is registered with DJP — that's required for e-Faktur to apply.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="c-name">Name *</Label>
                <Input id="c-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-code">Internal code</Label>
                <Input
                  id="c-code"
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                  placeholder="CUST-001"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-npwp">NPWP</Label>
                <Input
                  id="c-npwp"
                  value={form.npwp}
                  onChange={(e) => setForm((f) => ({ ...f, npwp: e.target.value }))}
                  placeholder="01.234.567.8-901.000"
                />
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
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="c-addr">Address</Label>
                <Input
                  id="c-addr"
                  value={form.address}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  placeholder="Jl. Sudirman No. 1, Jakarta"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-phone">Phone</Label>
                <Input
                  id="c-phone"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-email">Email</Label>
                <Input
                  id="c-email"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                />
              </div>
            </div>
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={onSave} disabled={submitting}>
                {submitting ? 'Saving…' : form.id ? 'Save changes' : 'Create customer'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">All customers</CardTitle>
            <CardDescription>{customers.length} total</CardDescription>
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
                <TableHead>Phone</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="font-mono text-xs">{c.code ?? '—'}</TableCell>
                  <TableCell className="font-mono text-xs">{c.npwp ?? '—'}</TableCell>
                  <TableCell>
                    {c.isPkp ? <Badge variant="secondary">PKP</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className="text-xs">{c.phone ?? '—'}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="icon" title="Edit" onClick={() => startEdit(c)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="outline" size="icon" title="Delete" onClick={() => onDelete(c)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {customers.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-sm text-muted-foreground">
                    {search ? 'No customers match this search.' : 'No customers yet — click "New customer" to start.'}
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
