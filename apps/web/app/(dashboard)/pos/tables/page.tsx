'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Plus, Users } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type Outlet = { id: string; code: string; name: string };
type Table = {
  id: string;
  outletId: string;
  code: string;
  label: string | null;
  capacity: number;
  status: 'available' | 'occupied' | 'reserved' | 'dirty' | 'blocked';
  currentSessionId: string | null;
};

// Tailwind class per status — kept here (small set, full strings = JIT-safe).
const STATUS_STYLE: Record<Table['status'], string> = {
  available: 'border-green-300 bg-green-50 text-green-800',
  occupied:  'border-orange-300 bg-orange-50 text-orange-800',
  reserved:  'border-blue-300 bg-blue-50 text-blue-800',
  dirty:     'border-amber-300 bg-amber-50 text-amber-800',
  blocked:   'border-zinc-300 bg-zinc-100 text-zinc-700'
};
const STATUS_LABEL: Record<Table['status'], string> = {
  available: 'Available',
  occupied:  'Occupied',
  reserved:  'Reserved',
  dirty:     'Needs cleaning',
  blocked:   'Blocked'
};

export default function TablesPage() {
  const { token } = useAuth();
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const [outletId, setOutletId] = useState<string>('');

  const outletList = outlets.data?.data ?? [];
  // Default to first outlet once loaded.
  const effectiveOutletId = outletId || outletList[0]?.id || '';

  const tablesParams = useMemo(
    () => (effectiveOutletId ? { outlet_id: effectiveOutletId } : undefined),
    [effectiveOutletId]
  );
  const tables = useApi<{ data: Table[] }>(
    token && effectiveOutletId ? '/v1/pos/tables' : null,
    { search: tablesParams }
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCapacity, setNewCapacity] = useState('2');
  const [seatPax, setSeatPax] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function call(path: string, method: 'POST' | 'PATCH', body?: object) {
    setBusy(path);
    setErr(null);
    try {
      await apiCall(path, { method, token: token ?? undefined, body });
      tables.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setBusy(null);
    }
  }

  async function onCreate() {
    if (!effectiveOutletId || !newCode.trim()) return;
    await call('/v1/pos/tables', 'POST', {
      outlet_id: effectiveOutletId,
      code: newCode.trim(),
      label: newLabel.trim() || undefined,
      capacity: Number(newCapacity) || 2
    });
    setNewCode('');
    setNewLabel('');
    setCreateOpen(false);
  }

  const list = tables.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tables</h1>
          <p className="text-sm text-muted-foreground">
            Floor map for dine-in. Seat a table to open a session, then ring up orders against it.
            Release when the bill is paid — the table goes to "needs cleaning", then "available".
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" /> New table
        </Button>
      </div>

      <Card>
        <CardContent className="flex items-end gap-3 pt-6">
          <div className="space-y-1.5">
            <Label htmlFor="t-outlet">Outlet</Label>
            <select
              id="t-outlet"
              value={effectiveOutletId}
              onChange={(e) => setOutletId(e.target.value)}
              className="flex h-10 w-64 rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {outletList.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} — {o.name}
                </option>
              ))}
              {outletList.length === 0 && <option value="">(no outlets yet)</option>}
            </select>
          </div>
          <div className="ml-auto flex gap-3 text-xs">
            {(['available', 'occupied', 'reserved', 'dirty', 'blocked'] as const).map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className={`inline-block h-3 w-3 rounded ${STATUS_STYLE[s].split(' ')[1]}`} />
                {STATUS_LABEL[s]}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      {createOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Create table</CardTitle>
            <CardDescription>Code is short and unique per outlet (e.g. T1, W2, A3).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-[120px_1fr_120px_auto]">
            <div className="space-y-1.5">
              <Label htmlFor="nt-code">Code *</Label>
              <Input id="nt-code" value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="T1" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nt-label">Label</Label>
              <Input id="nt-label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Window 1" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nt-cap">Capacity</Label>
              <Input id="nt-cap" type="number" min={1} value={newCapacity} onChange={(e) => setNewCapacity(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button onClick={onCreate} disabled={!newCode.trim() || busy === '/v1/pos/tables'}>
                Create
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {err && (
        <div className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {list.map((t) => {
          const pathSeat = `/v1/pos/tables/${t.id}/seat`;
          const pathRelease = `/v1/pos/tables/${t.id}/release`;
          const pathClean = `/v1/pos/tables/${t.id}/clean`;
          return (
            <div
              key={t.id}
              className={`flex flex-col gap-2 rounded-lg border-2 p-3 ${STATUS_STYLE[t.status]}`}
            >
              <div className="flex items-center justify-between">
                <div className="font-mono text-lg font-semibold">{t.code}</div>
                <div className="flex items-center gap-1 text-xs">
                  <Users className="h-3 w-3" /> {t.capacity}
                </div>
              </div>
              {t.label && <div className="text-xs opacity-80">{t.label}</div>}
              <div className="text-[10px] font-medium uppercase tracking-wide">
                {STATUS_LABEL[t.status]}
              </div>
              {t.currentSessionId && (
                <Link
                  href={`/pos/sessions/${t.currentSessionId}`}
                  className="text-xs font-mono underline-offset-2 hover:underline"
                  title="Open session bill"
                >
                  Session #{t.currentSessionId.slice(-6)}
                </Link>
              )}

              <div className="mt-auto flex flex-col gap-1.5">
                {t.status === 'available' && (
                  <div className="flex gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      placeholder="Pax"
                      value={seatPax[t.id] ?? ''}
                      onChange={(e) => setSeatPax((p) => ({ ...p, [t.id]: e.target.value }))}
                      className="h-8 w-16"
                    />
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => call(pathSeat, 'POST', { pax: Number(seatPax[t.id] ?? 1) || 1 })}
                      disabled={busy === pathSeat}
                    >
                      Seat
                    </Button>
                  </div>
                )}
                {t.status === 'occupied' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => call(pathRelease, 'POST', {})}
                    disabled={busy === pathRelease}
                  >
                    Release
                  </Button>
                )}
                {t.status === 'dirty' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => call(pathClean, 'POST', {})}
                    disabled={busy === pathClean}
                  >
                    Mark clean
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {!tables.loading && list.length === 0 && (
          <div className="col-span-full rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
            No tables at this outlet yet — click "New table" to add one.
          </div>
        )}
      </div>
    </div>
  );
}
