'use client';

import { useEffect, useState } from 'react';
import { ChefHat, Check, Clock } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type Outlet = { id: string; code: string; name: string };
type Ticket = {
  id: string;
  outletId: string;
  productName: string;
  qty: string;
  notes: string | null;
  status: string;
  firedAt: string;
  inProgressAt: string | null;
};

export default function KdsPage() {
  const { token } = useAuth();
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const [outletId, setOutletId] = useState('');

  useEffect(() => {
    if (!outletId && outlets.data?.data.length) setOutletId(outlets.data.data[0].id);
  }, [outlets.data, outletId]);

  const tickets = useApi<{ data: Ticket[] }>(
    token && outletId ? '/v1/pos/kds/tickets' : null,
    { search: { outlet_id: outletId } }
  );

  // Poll every 2s while the page is open.
  useEffect(() => {
    if (!outletId) return;
    const id = setInterval(() => tickets.reload(), 2000);
    return () => clearInterval(id);
  }, [outletId]);

  const [err, setErr] = useState<string | null>(null);

  async function transition(ticketId: string, to: 'in_progress' | 'ready' | 'served') {
    try {
      await apiCall(`/v1/pos/kds/tickets/${ticketId}/transitions`, {
        method: 'POST',
        token: token ?? undefined,
        body: { to }
      });
      tickets.reload();
    } catch (caught) {
      const e = caught as ApiCallError;
      setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
    }
  }

  const ticketList = tickets.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ChefHat className="h-6 w-6" /> Kitchen Display
          </h1>
          <p className="text-sm text-muted-foreground">
            Pending tickets refresh every 2 seconds.
          </p>
        </div>
        <select
          value={outletId}
          onChange={(e) => setOutletId(e.target.value)}
          className="flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          {outlets.data?.data.map((o) => (
            <option key={o.id} value={o.id}>
              {o.code}
            </option>
          ))}
        </select>
      </div>

      {err && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{err}</p>}

      {ticketList.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No pending tickets.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ticketList.map((t) => {
            const isInProgress = t.status === 'in_progress';
            const ageMs = Date.now() - new Date(t.firedAt).getTime();
            const ageMin = Math.floor(ageMs / 60000);
            return (
              <Card
                key={t.id}
                className={
                  isInProgress
                    ? 'border-amber-300 bg-amber-50/50'
                    : 'border-blue-300 bg-blue-50/50'
                }
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between">
                    <CardTitle className="text-base">
                      {Number(t.qty)} × {t.productName}
                    </CardTitle>
                    <Badge variant={isInProgress ? 'default' : 'secondary'}>{t.status}</Badge>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="h-3 w-3" /> {ageMin} min
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  {t.notes && (
                    <div className="rounded-md bg-background/70 p-2 text-sm italic">
                      {t.notes}
                    </div>
                  )}
                  <div className="flex gap-2">
                    {t.status === 'fired' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1"
                        onClick={() => transition(t.id, 'in_progress')}
                      >
                        Start
                      </Button>
                    )}
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => transition(t.id, 'ready')}
                    >
                      <Check className="mr-1 h-3 w-3" />
                      Ready
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
