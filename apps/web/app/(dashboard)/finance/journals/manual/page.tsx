'use client';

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

type Account = { id: string; code: string; name: string; type: string; isPostable: boolean; isActive: boolean };
type Line = { account_id: string; debit: string; credit: string; description: string };

const emptyLine = (): Line => ({ account_id: '', debit: '', credit: '', description: '' });

export default function ManualJournalPage() {
  const { token } = useAuth();
  const coa = useApi<{ data: Account[] }>(token ? '/v1/finance/chart-of-accounts' : null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const accounts = useMemo(
    () => (coa.data?.data ?? []).filter((a) => a.isPostable && a.isActive),
    [coa.data]
  );

  const totalDebit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const imbalance = totalDebit - totalCredit;
  const ready =
    !!date &&
    lines.length >= 2 &&
    lines.every((l) => l.account_id && ((Number(l.debit) > 0) !== (Number(l.credit) > 0))) &&
    Math.abs(imbalance) < 0.01;

  function setLine(idx: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }
  function addLine() {
    setLines((prev) => [...prev, emptyLine()]);
  }
  function removeLine(idx: number) {
    setLines((prev) => (prev.length <= 2 ? prev : prev.filter((_, i) => i !== idx)));
  }

  async function onPost() {
    setSubmitting(true);
    setErr(null);
    setOk(null);
    try {
      const res = await apiCall<{ data: { id: string; referenceNo: string } }>(
        '/v1/finance/journals/manual',
        {
          method: 'POST',
          token: token ?? undefined,
          body: {
            date,
            description: description || undefined,
            lines: lines.map((l) => ({
              account_id: l.account_id,
              debit: Number(l.debit) > 0 ? l.debit : undefined,
              credit: Number(l.credit) > 0 ? l.credit : undefined,
              description: l.description || undefined
            }))
          }
        }
      );
      setOk(`Posted journal ${res.data.referenceNo}`);
      setLines([emptyLine(), emptyLine()]);
      setDescription('');
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Manual Journal</h1>
        <p className="text-sm text-muted-foreground">
          Post a balanced double-entry journal. Each line must have exactly one of Dr or Cr &gt; 0, and
          total Dr must equal total Cr. The target period must be open.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Header</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="mj-date">Date</Label>
              <Input id="mj-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mj-desc">Description</Label>
              <Input
                id="mj-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Bank deposit / payroll accrual / depreciation"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Lines</CardTitle>
          <CardDescription>{lines.length} lines · minimum 2</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {lines.map((l, idx) => (
            <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_140px_140px_1fr_36px]">
              <select
                value={l.account_id}
                onChange={(e) => setLine(idx, { account_id: e.target.value })}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Account…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
              <Input
                inputMode="decimal"
                placeholder="Debit"
                value={l.debit}
                onChange={(e) => setLine(idx, { debit: e.target.value, credit: '' })}
              />
              <Input
                inputMode="decimal"
                placeholder="Credit"
                value={l.credit}
                onChange={(e) => setLine(idx, { credit: e.target.value, debit: '' })}
              />
              <Input
                placeholder="Line description (optional)"
                value={l.description}
                onChange={(e) => setLine(idx, { description: e.target.value })}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => removeLine(idx)}
                disabled={lines.length <= 2}
                title="Remove line"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="mr-2 h-4 w-4" /> Add line
          </Button>

          <div className="grid gap-3 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted-foreground">Total debit</div>
              <div className="font-mono font-semibold">{formatIdr(totalDebit)}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Total credit</div>
              <div className="font-mono font-semibold">{formatIdr(totalCredit)}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Imbalance</div>
              <div
                className={`font-mono font-semibold ${
                  Math.abs(imbalance) < 0.01 ? 'text-green-600' : 'text-destructive'
                }`}
              >
                {formatIdr(imbalance)}
              </div>
            </div>
          </div>

          {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}
          {ok && <p className="rounded-md bg-green-50 p-2 text-sm text-green-700">{ok}</p>}

          <div className="flex justify-end">
            <Button onClick={onPost} disabled={!ready || submitting}>
              {submitting ? 'Posting…' : 'Post journal'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
