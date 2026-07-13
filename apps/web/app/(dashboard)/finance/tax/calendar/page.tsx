'use client';

import { FormEvent, useMemo, useState } from 'react';
import { CalendarClock, Check } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { apiCall, ApiCallError } from '@/lib/api';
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
import { Badge } from '@/components/ui/badge';

type Event = {
  source: 'derived' | 'override';
  id?: string;
  due_date: string;
  category: 'ppn' | 'pph21' | 'pph25' | 'bpjs' | 'spt' | 'other';
  title: string;
  status?: 'pending' | 'done' | 'skipped';
  notes?: string | null;
  done_at?: string | null;
};

const CATS = ['ppn', 'pph21', 'pph25', 'bpjs', 'spt', 'other'] as const;

function defaultRange(): { from: string; to: string } {
  const today = new Date();
  const from = today.toISOString().slice(0, 10);
  const next = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0));
  const to = next.toISOString().slice(0, 10);
  return { from, to };
}

export default function TaxCalendarPage() {
  const { token } = useAuth();
  const [{ from, to }, setRange] = useState(defaultRange);

  const events = useApi<{ data: { from: string; to: string; events: Event[] } }>(
    token ? '/v1/finance/tax/calendar' : null,
    { search: { from, to } }
  );

  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState<(typeof CATS)[number]>('spt');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const list = events.data?.data?.events ?? [];
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await apiCall('/v1/finance/tax/calendar', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          due_date: dueDate,
          category,
          title: title.trim(),
          notes: notes.trim() || undefined
        }
      });
      setDueDate('');
      setTitle('');
      setNotes('');
      events.reload();
    } catch (caught) {
      setErr(caught instanceof ApiCallError ? caught.message : 'Failed to add');
    } finally {
      setBusy(false);
    }
  }

  async function markDone(id: string) {
    try {
      await apiCall(`/v1/finance/tax/calendar/${id}`, {
        method: 'PATCH',
        token: token ?? undefined,
        body: { status: 'done' }
      });
      events.reload();
    } catch (caught) {
      setErr(caught instanceof ApiCallError ? caught.message : 'Failed to mark done');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tax calendar</h1>
        <p className="text-sm text-muted-foreground">
          Upcoming Indonesian tax deadlines. PPN/PPh/BPJS dates are derived from the masa pajak;
          add overrides for SPT Tahunan or other one-offs.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm uppercase text-muted-foreground">Window</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="from">From</Label>
              <Input
                id="from"
                type="date"
                value={from}
                onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="to">To</Label>
              <Input
                id="to"
                type="date"
                value={to}
                onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a one-off deadline</CardTitle>
          <CardDescription>
            Use this for SPT Tahunan, audit deadlines, BPJS rate change cutoffs, etc.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="grid gap-3 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="d-date">Date</Label>
              <Input
                id="d-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="d-cat">Category</Label>
              <select
                id="d-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as (typeof CATS)[number])}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {CATS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="d-title">Title</Label>
              <Input
                id="d-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5 md:col-span-3">
              <Label htmlFor="d-notes">Notes</Label>
              <Input id="d-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? 'Adding…' : 'Add'}
              </Button>
            </div>
          </form>
          {err && (
            <p className="mt-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Deadlines ({list.length})</CardTitle>
          <CardDescription>
            Derived deadlines are recomputed every load. Overrides persist.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {list.map((ev, i) => {
            const overdue = ev.due_date < todayStr && ev.status !== 'done';
            return (
              <div
                key={ev.id ?? `${ev.due_date}-${ev.title}-${i}`}
                className={`flex items-center justify-between gap-3 rounded-md border p-3 ${
                  ev.status === 'done'
                    ? 'bg-muted/30 opacity-70'
                    : overdue
                      ? 'border-destructive/30 bg-destructive/5'
                      : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  <CalendarClock className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <div className="font-medium">{ev.title}</div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{ev.due_date}</span>
                      <Badge variant="outline" className="uppercase">
                        {ev.category}
                      </Badge>
                      {ev.source === 'override' && <Badge variant="secondary">override</Badge>}
                      {overdue && <Badge variant="destructive">overdue</Badge>}
                      {ev.status === 'done' && <Badge>done</Badge>}
                    </div>
                  </div>
                </div>
                {ev.source === 'override' && ev.id && ev.status !== 'done' && (
                  <Button variant="outline" size="sm" onClick={() => markDone(ev.id!)}>
                    <Check className="mr-1 h-3.5 w-3.5" />
                    Mark done
                  </Button>
                )}
              </div>
            );
          })}
          {list.length === 0 && !events.loading && (
            <p className="text-center text-sm text-muted-foreground">No deadlines in this window.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
