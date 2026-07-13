'use client';

import { useState } from 'react';
import { ArrowDownToLine, Receipt as ReceiptIcon, TrendingUp, Undo2 } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

type SalesReport = {
  date: string;
  outlet_id: string | null;
  tx_count: number;
  gross_revenue: string;
  tax_total: string;
  refund_count: number;
  refund_total: string;
  net_revenue: string;
  avg_ticket: string;
  top_products: {
    product_id: string;
    sku: string;
    name: string;
    qty_sold: string;
    revenue: string;
    tx_count: number;
  }[];
};

type Outlet = { id: string; code: string; name: string };

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function SalesSummaryCard() {
  const { token } = useAuth();
  const [date, setDate] = useState(todayISO());
  const [outletId, setOutletId] = useState('');
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const report = useApi<{ data: SalesReport }>(
    token ? '/v1/pos/reports/sales' : null,
    { search: { date, outlet_id: outletId || undefined } }
  );
  const data = report.data?.data;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-end justify-between gap-4">
          <div>
            <CardTitle className="text-base">Sales today</CardTitle>
            <CardDescription>
              POS commits aggregated from <code className="text-xs">pos_transaction</code> + refunds.
            </CardDescription>
          </div>
          <div className="flex items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="r-outlet" className="text-xs">Outlet</Label>
              <select
                id="r-outlet"
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                className="flex h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">All outlets</option>
                {outlets.data?.data?.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="r-date" className="text-xs">Date</Label>
              <Input
                id="r-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-9 w-40 text-xs"
              />
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {report.loading && !data && (
          <p className="text-center text-sm text-muted-foreground">Loading…</p>
        )}

        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric
                icon={<TrendingUp className="h-4 w-4" />}
                label="Net revenue"
                value={formatIdr(data.net_revenue)}
                hint={`${formatIdr(data.gross_revenue)} gross`}
              />
              <Metric
                icon={<ReceiptIcon className="h-4 w-4" />}
                label="Transactions"
                value={String(data.tx_count)}
                hint={`avg ${formatIdr(data.avg_ticket)}`}
              />
              <Metric
                icon={<ArrowDownToLine className="h-4 w-4" />}
                label="Tax (PPN)"
                value={formatIdr(data.tax_total)}
                hint="included in gross"
              />
              <Metric
                icon={<Undo2 className="h-4 w-4" />}
                label="Refunds"
                value={data.refund_count > 0 ? `−${formatIdr(data.refund_total)}` : '—'}
                hint={`${data.refund_count} refund(s)`}
                tone={data.refund_count > 0 ? 'warn' : undefined}
              />
            </div>

            <div>
              <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
                Top products
              </div>
              {data.top_products.length === 0 ? (
                <p className="rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">
                  No sales yet for {data.date}.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Tx</TableHead>
                      <TableHead className="text-right">Revenue</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.top_products.map((p, idx) => (
                      <TableRow key={p.product_id}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Badge variant="muted" className="font-mono text-[10px]">
                              #{idx + 1}
                            </Badge>
                            <div>
                              <div className="font-medium">{p.name}</div>
                              <div className="font-mono text-xs text-muted-foreground">{p.sku}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{Number(p.qty_sold)}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{p.tx_count}</TableCell>
                        <TableCell className="text-right font-medium">{formatIdr(p.revenue)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Metric({
  icon,
  label,
  value,
  hint,
  tone
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: 'warn';
}) {
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </div>
      <div
        className={`mt-1 text-lg font-semibold tracking-tight ${
          tone === 'warn' ? 'text-amber-600' : ''
        }`}
      >
        {value}
      </div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
