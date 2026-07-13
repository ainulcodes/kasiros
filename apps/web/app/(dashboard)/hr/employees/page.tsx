'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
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

type Employee = {
  id: string;
  code: string | null;
  name: string;
  nik: string | null;
  npwp: string | null;
  ptkpStatus: string;
  basicSalary: string;
  bankName: string | null;
  bankAccountNo: string | null;
  email: string | null;
  phone: string | null;
  joinedAt: string | null;
  status: string;
};

type FormState = {
  id: string | null;
  code: string;
  name: string;
  nik: string;
  npwp: string;
  ptkpStatus: string;
  basicSalary: string;
  bankName: string;
  bankAccountNo: string;
  email: string;
  phone: string;
  joinedAt: string;
};

const emptyForm = (): FormState => ({
  id: null, code: '', name: '', nik: '', npwp: '',
  ptkpStatus: 'TK/0', basicSalary: '0',
  bankName: '', bankAccountNo: '', email: '', phone: '', joinedAt: ''
});

export default function EmployeesPage() {
  const { token } = useAuth();
  const [search, setSearch] = useState('');
  const params = useMemo(() => (search.trim() ? { q: search.trim() } : undefined), [search]);
  const list = useApi<{ data: Employee[] }>(token ? '/v1/hr/employees' : null, { search: params });
  const ptkpOpts = useApi<{ data: { code: string; ptkp: number }[] }>(token ? '/v1/hr/ptkp-statuses' : null);

  const [form, setForm] = useState<FormState>(emptyForm());
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function startCreate() { setForm(emptyForm()); setErr(null); setOpen(true); }
  function startEdit(e: Employee) {
    setForm({
      id: e.id, code: e.code ?? '', name: e.name,
      nik: e.nik ?? '', npwp: e.npwp ?? '',
      ptkpStatus: e.ptkpStatus, basicSalary: e.basicSalary,
      bankName: e.bankName ?? '', bankAccountNo: e.bankAccountNo ?? '',
      email: e.email ?? '', phone: e.phone ?? '',
      joinedAt: e.joinedAt ?? ''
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
        nik: form.nik || undefined,
        npwp: form.npwp || undefined,
        ptkp_status: form.ptkpStatus,
        basic_salary: form.basicSalary || '0',
        bank_name: form.bankName || undefined,
        bank_account_no: form.bankAccountNo || undefined,
        email: form.email || undefined,
        phone: form.phone || undefined,
        joined_at: form.joinedAt || undefined
      };
      if (form.id) {
        await apiCall(`/v1/hr/employees/${form.id}`, { method: 'PATCH', token: token ?? undefined, body });
      } else {
        await apiCall('/v1/hr/employees', { method: 'POST', token: token ?? undefined, body });
      }
      setOpen(false); setForm(emptyForm()); list.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally { setSubmitting(false); }
  }

  async function onDelete(e: Employee) {
    if (!confirm(`Soft-delete "${e.name}"? Past payroll runs stay attached.`)) return;
    try {
      await apiCall(`/v1/hr/employees/${e.id}`, { method: 'DELETE', token: token ?? undefined });
      list.reload();
    } catch (caught) {
      const ce = caught as ApiCallError;
      alert(`${ce.code ?? 'ERROR'}: ${ce.message}`);
    }
  }

  const employees = list.data?.data ?? [];
  const ptkpList = ptkpOpts.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Employees</h1>
          <p className="text-sm text-muted-foreground">
            HR master. PTKP status drives the PPh 21 deduction; basic salary drives BPJS too.
          </p>
        </div>
        <Button onClick={startCreate}>
          <Plus className="mr-2 h-4 w-4" /> Hire employee
        </Button>
      </div>

      {open && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{form.id ? 'Edit employee' : 'New employee'}</CardTitle>
            <CardDescription>
              PTKP code defines tax-free allowance. TK = single, K = married, K/I = combined when
              both spouses work, suffix = dependent count.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="e-name">Name *</Label>
                <Input id="e-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-code">Employee code</Label>
                <Input id="e-code" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="EMP-001" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-nik">NIK (16 digits)</Label>
                <Input id="e-nik" value={form.nik} onChange={(e) => setForm((f) => ({ ...f, nik: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-npwp">NPWP (optional)</Label>
                <Input id="e-npwp" value={form.npwp} onChange={(e) => setForm((f) => ({ ...f, npwp: e.target.value }))} placeholder="If registered" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-ptkp">PTKP status</Label>
                <select
                  id="e-ptkp"
                  value={form.ptkpStatus}
                  onChange={(e) => setForm((f) => ({ ...f, ptkpStatus: e.target.value }))}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {ptkpList.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} — PTKP {formatIdr(p.ptkp)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-salary">Basic salary (IDR / month) *</Label>
                <Input id="e-salary" inputMode="decimal" value={form.basicSalary} onChange={(e) => setForm((f) => ({ ...f, basicSalary: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-joined">Joined date</Label>
                <Input id="e-joined" type="date" value={form.joinedAt} onChange={(e) => setForm((f) => ({ ...f, joinedAt: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-bank">Bank</Label>
                <Input id="e-bank" value={form.bankName} onChange={(e) => setForm((f) => ({ ...f, bankName: e.target.value }))} placeholder="BCA / Mandiri / ..." />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-acc">Bank account no.</Label>
                <Input id="e-acc" value={form.bankAccountNo} onChange={(e) => setForm((f) => ({ ...f, bankAccountNo: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="e-phone">Phone</Label>
                <Input id="e-phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="e-email">Email</Label>
                <Input id="e-email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </div>
            </div>
            {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
              <Button onClick={onSave} disabled={submitting}>
                {submitting ? 'Saving…' : form.id ? 'Save changes' : 'Hire'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">All employees</CardTitle>
            <CardDescription>{employees.length} total · only active ones run payroll</CardDescription>
          </div>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="w-64" />
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>PTKP</TableHead>
                <TableHead className="text-right">Basic salary</TableHead>
                <TableHead>Bank</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="font-medium">{e.name}</TableCell>
                  <TableCell className="font-mono text-xs">{e.code ?? '—'}</TableCell>
                  <TableCell><Badge variant="outline">{e.ptkpStatus}</Badge></TableCell>
                  <TableCell className="text-right font-mono">{formatIdr(e.basicSalary)}</TableCell>
                  <TableCell className="text-xs">{e.bankName ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant={e.status === 'active' ? 'secondary' : 'outline'}>{e.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="icon" title="Edit" onClick={() => startEdit(e)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="outline" size="icon" title="Delete" onClick={() => onDelete(e)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {employees.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                    {search ? 'No matches.' : 'No employees yet — click "Hire employee" to start.'}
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
