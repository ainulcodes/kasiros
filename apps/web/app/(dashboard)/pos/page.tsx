'use client';

import Link from 'next/link';
import { useEffect, useState } from "react";
import { Banknote, Check, Minus, Plus, Printer, Receipt as ReceiptIcon, Search, Trash2 } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { apiCall, ApiCallError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatIdr } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type Outlet = { id: string; code: string; name: string; defaultTaxRate: string; serviceChargePct: string | null };
type Shift = { id: string; outletId: string; status: string; openedAt: string };
type Product = { id: string; sku: string; name: string; basePrice: string; status: string };

type CartLine = { product: Product; qty: number };

type ReceiptItem = {
  id: string;
  sku: string;
  name: string;
  qty: string;
  unitPrice: string;
  lineTotal: string;
};

type ReceiptPayment = { id: string; method: string; amount: string };

type CommitResponse = {
  data: {
    id: string;
    receiptNumber: string;
    grandTotal: string;
    taxTotal: string;
    subtotal: string;
    serviceCharge: string;
    discountTotal: string;
    paidTotal: string;
    changeDue: string;
    outletId: string;
    paidAt: string | null;
    items: ReceiptItem[];
    payments: ReceiptPayment[];
  };
};

type PaymentLine = { method: string; amount: string };

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'qris', label: 'QRIS' },
  { value: 'card', label: 'Card' },
  { value: 'ewallet', label: 'E-wallet' },
  { value: 'va', label: 'Virtual Account' }
] as const;

type PrintableReceiptProps = {
  receipt: CommitResponse['data'];
  outletName: string;
  outletCode: string;
};

export default function PosTerminalPage() {
  const { token } = useAuth();
  const outlets = useApi<{ data: Outlet[] }>(token ? '/v1/pos/outlets' : null);
  const customers = useApi<{ data: { id: string; name: string; npwp: string | null; isPkp: boolean }[] }>(
    token ? '/v1/master/customers' : null
  );
  const openTables = useApi<{ data: { id: string; code: string; label: string | null; status: string; currentSessionId: string | null }[] }>(
    token ? '/v1/pos/tables' : null,
    { search: { status: 'occupied' } }
  );
  const shifts = useApi<{ data: Shift[] }>(
    token ? '/v1/pos/shifts' : null,
    { search: { status: 'open' } }
  );
  const [q, setQ] = useState('');
  const products = useApi<{ data: Product[] }>(
    token ? '/v1/master/products' : null,
    { search: { q, status: 'active' } }
  );

  const [outletId, setOutletId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([{ method: 'cash', amount: '' }]);
  const [discountAmount, setDiscountAmount] = useState('');
  const [serviceChargeOverride, setServiceChargeOverride] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<string>('');
  const [sessionId, setSessionId] = useState<string>('');
  const [committing, setCommitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CommitResponse['data'] | null>(null);

  // Auto-pick the first outlet
  useEffect(() => {
    if (!outletId && outlets.data?.data?.length) {
      setOutletId(outlets.data.data[0].id);
    }
  }, [outlets.data, outletId]);

  const currentOutlet = outlets.data?.data?.find((o) => o.id === outletId);
  const currentShift = shifts.data?.data?.find((s) => s.outletId === outletId && s.status === 'open');
  const taxRate = currentOutlet ? Number(currentOutlet.defaultTaxRate) : 0;

  const subtotalInclusive = cart.reduce(
    (s, l) => s + l.qty * Number(l.product.basePrice),
    0
  );
  // Tax-inclusive: extract tax from line totals
  const taxTotal = subtotalInclusive - subtotalInclusive / (1 + taxRate / 100);
  const subtotalExclTax = subtotalInclusive - taxTotal;

  const serviceChargePct = Number(
    serviceChargeOverride ?? currentOutlet?.serviceChargePct ?? '0'
  );
  const serviceCharge = subtotalExclTax * (serviceChargePct / 100);
  const discount = Math.max(0, Math.min(Number(discountAmount || '0'), subtotalExclTax));
  const grandTotal = subtotalExclTax + serviceCharge - discount + taxTotal;

  const paid = paymentLines.reduce((s, p) => s + Number(p.amount || '0'), 0);
  const changeDue = Math.max(0, paid - grandTotal);
  const outstanding = Math.max(0, grandTotal - paid);

  const productList = products.data?.data ?? [];

  function addToCart(p: Product) {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product.id === p.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [...prev, { product: p, qty: 1 }];
    });
  }

  function adjustQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.product.id === productId ? { ...l, qty: Math.max(0, l.qty + delta) } : l))
        .filter((l) => l.qty > 0)
    );
  }

  function removeLine(productId: string) {
    setCart((prev) => prev.filter((l) => l.product.id !== productId));
  }

  async function onCommit() {
    if (!currentOutlet || !currentShift || cart.length === 0) return;
    if (paid + 1e-6 < grandTotal) {
      setErr('Payment is less than total');
      return;
    }
    const validPayments = paymentLines.filter((p) => Number(p.amount) > 0);
    if (validPayments.length === 0) {
      setErr('Add at least one payment');
      return;
    }
    setCommitting(true);
    setErr(null);
    try {
      const res = await apiCall<CommitResponse>('/v1/pos/transactions:commit', {
        method: 'POST',
        token: token ?? undefined,
        body: {
          outlet_id: currentOutlet.id,
          shift_id: currentShift.id,
          items: cart.map((l) => ({ product_id: l.product.id, qty: String(l.qty) })),
          payments: validPayments.map((p) => ({ method: p.method, amount: p.amount })),
          service_charge_pct: serviceChargeOverride ?? undefined,
          discount_amount: discount > 0 ? String(discount) : undefined,
          customer_id: customerId || undefined,
          session_id: sessionId || undefined
        }
      });
      setReceipt(res.data);
      setCart([]);
      setPaymentLines([{ method: 'cash', amount: '' }]);
      setDiscountAmount('');
      setServiceChargeOverride(null);
      setCustomerId('');
      // Keep sessionId — same cashier likely rings multiple items against the same table.
    } catch (caught) {
      // Network-level failure → enqueue to the IndexedDB outbox so the cashier
      // can keep ringing. The sidebar shows "Syncing · N pending" until the
      // drain loop catches up. Server-side errors (4xx/5xx with parsed body)
      // surface as an inline error like before — they're not network blips,
      // they're domain conflicts.
      const e = caught as ApiCallError;
      const isNetworkError = !e.status;
      if (isNetworkError) {
        try {
          const { clientOpId, enqueue, getDeviceId } = await import('@/lib/outbox');
          const deviceId = await getDeviceId();
          const opId = clientOpId();
          await enqueue({
            client_op_id: opId,
            device_id: deviceId,
            type: 'transaction.create',
            payload: {
              outlet_id: currentOutlet.id,
              shift_id: currentShift.id,
              items: cart.map((l) => ({ product_id: l.product.id, qty: String(l.qty) })),
              payments: validPayments.map((p) => ({ method: p.method, amount: p.amount })),
              service_charge_pct: serviceChargeOverride ?? undefined,
              discount_amount: discount > 0 ? String(discount) : undefined,
              customer_id: customerId || undefined,
              session_id: sessionId || undefined,
              client_id: opId
            }
          });
          setErr(`Offline — queued as ${opId.slice(-8)} for sync. Sidebar shows pending count.`);
          setCart([]);
          setPaymentLines([{ method: 'cash', amount: '' }]);
          setDiscountAmount('');
          setServiceChargeOverride(null);
          setCustomerId('');
        } catch (qErr) {
          setErr(`Queue failed: ${qErr instanceof Error ? qErr.message : 'unknown'}`);
        }
      } else {
        setErr(`${e.code ?? 'ERROR'}: ${e.message}`);
      }
    } finally {
      setCommitting(false);
    }
  }

  // ── Empty / preflight states ───────────────────────────────────────────
  const outletCount = outlets.data?.data.length ?? 0;
  if (!outlets.loading && outletCount === 0) {
    return <SetupCta href="/pos/outlets" label="Create your first outlet" />;
  }
  if (!shifts.loading && currentOutlet && !currentShift) {
    return <SetupCta href="/pos/shifts" label={`Open a shift for ${currentOutlet.code}`} />;
  }

  // ── Receipt screen ─────────────────────────────────────────────────────
  if (receipt) {
    return (
      <>
        <div className="mx-auto max-w-md print:hidden">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Check className="h-5 w-5 text-green-600" />
                <CardTitle className="text-base">Sale committed</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <div className="text-xs uppercase text-muted-foreground">Receipt number</div>
                <div className="font-mono text-lg">{receipt.receiptNumber}</div>
              </div>

              {receipt.items.length > 0 && (
                <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-sm">
                  {receipt.items.map((i) => (
                    <div key={i.id} className="flex items-start justify-between gap-3">
                      <span className="flex-1">
                        <span className="text-muted-foreground">{Number(i.qty)}×</span>{' '}
                        {i.name}
                      </span>
                      <span className="font-mono">{formatIdr(i.lineTotal)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-muted-foreground">Subtotal</div>
                  <div>{formatIdr(receipt.subtotal)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Tax (PPN)</div>
                  <div>{formatIdr(receipt.taxTotal)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Total</div>
                  <div className="font-semibold">{formatIdr(receipt.grandTotal)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Paid</div>
                  <div>{formatIdr(receipt.paidTotal)}</div>
                </div>
                <div className="col-span-2 border-t pt-2">
                  <div className="text-muted-foreground">Change</div>
                  <div className="text-xl font-semibold">{formatIdr(receipt.changeDue)}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => window.print()}>
                  <Printer className="mr-2 h-4 w-4" /> Print
                </Button>
                <Button onClick={() => setReceipt(null)}>
                  <ReceiptIcon className="mr-2 h-4 w-4" /> New sale
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <PrintableReceipt
          receipt={receipt}
          outletName={currentOutlet?.name ?? '—'}
          outletCode={currentOutlet?.code ?? '—'}
        />
      </>
    );
  }

  // ── Main terminal ──────────────────────────────────────────────────────
  return (
    <div className="grid h-[calc(100vh-3rem)] gap-4 lg:grid-cols-[1fr_400px]">
      <Card className="flex flex-col">
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <div>
            <CardTitle className="text-base">Catalog</CardTitle>
            {currentOutlet && (
              <p className="text-xs text-muted-foreground">
                Outlet {currentOutlet.code} · PPN {taxRate.toFixed(2)}%
              </p>
            )}
          </div>
          <div className="relative w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="pl-9"
            />
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto">
          {productList.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              No products. <Link href="/master/products" className="ml-1 underline">Add some</Link>.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {productList.map((p) => (
                <button
                  key={p.id}
                  onClick={() => addToCart(p)}
                  className="flex h-24 flex-col items-start justify-between rounded-md border bg-card p-3 text-left transition-colors hover:border-primary hover:bg-accent"
                >
                  <span className="line-clamp-2 text-sm font-medium">{p.name}</span>
                  <span className="text-sm font-semibold">{formatIdr(p.basePrice)}</span>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="flex flex-col">
        <CardHeader className="space-y-0 pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Cart</CardTitle>
            <Badge variant="muted">{cart.length} line{cart.length === 1 ? '' : 's'}</Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-3 overflow-hidden">
          <div className="flex-1 overflow-y-auto pr-1">
            {cart.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Tap a product to add it here.
              </p>
            ) : (
              <ul className="space-y-2">
                {cart.map((line) => (
                  <li key={line.product.id} className="flex items-start gap-2 rounded-md border p-2">
                    <div className="flex-1">
                      <div className="text-sm font-medium">{line.product.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatIdr(line.product.basePrice)} ea
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => adjustQty(line.product.id, -1)}>
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="w-7 text-center text-sm">{line.qty}</span>
                      <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => adjustQty(line.product.id, 1)}>
                        <Plus className="h-3 w-3" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => removeLine(line.product.id)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Optional dine-in session attach */}
          <div className="space-y-2 border-t pt-3 text-sm">
            <label className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-muted-foreground">Table</span>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">Takeaway (no table)</option>
                {(openTables.data?.data ?? [])
                  .filter((t) => t.currentSessionId)
                  .map((t) => (
                    <option key={t.id} value={t.currentSessionId!}>
                      {t.code}
                      {t.label ? ` · ${t.label}` : ''}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          {/* Optional customer attach — fills NPWP / NAMA on e-Faktur for this sale */}
          <div className="space-y-2 border-t pt-3 text-sm">
            <label className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-muted-foreground">Customer</span>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">Walk-in (none)</option>
                {(customers.data?.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.npwp ? ` · ${c.npwp}` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Charges row: discount + service-charge toggle */}
          <div className="space-y-2 border-t pt-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Discount</span>
              <Input
                inputMode="numeric"
                placeholder="0"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="h-8 flex-1"
              />
            </div>
            <label className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                Service charge ({serviceChargePct.toFixed(1)}%)
              </span>
              <input
                type="checkbox"
                checked={serviceCharge > 0}
                onChange={(e) =>
                  setServiceChargeOverride(e.target.checked ? null : '0')
                }
                className="h-4 w-4"
                title="Toggle off to skip the outlet's default service charge"
              />
            </label>
          </div>

          <div className="space-y-1.5 border-t pt-3 text-sm">
            <Row label="Subtotal" value={formatIdr(subtotalExclTax)} />
            {serviceCharge > 0 && <Row label="Service charge" value={formatIdr(serviceCharge)} />}
            {discount > 0 && <Row label="Discount" value={`−${formatIdr(discount)}`} />}
            <Row label={`PPN ${taxRate}%`} value={formatIdr(taxTotal)} />
            <Row label="Total" value={formatIdr(grandTotal)} bold />
          </div>

          {/* Multi-payment editor */}
          <div className="space-y-2 border-t pt-3">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              Payments
            </div>
            {paymentLines.map((p, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <select
                  value={p.method}
                  onChange={(e) =>
                    setPaymentLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, method: e.target.value } : l))
                    )
                  }
                  className="flex h-9 flex-shrink-0 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <Input
                  inputMode="numeric"
                  placeholder={idx === paymentLines.length - 1 && outstanding > 0
                    ? String(Math.round(outstanding))
                    : '0'}
                  value={p.amount}
                  onChange={(e) =>
                    setPaymentLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, amount: e.target.value } : l))
                    )
                  }
                  className="h-9"
                />
                {paymentLines.length > 1 && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    onClick={() =>
                      setPaymentLines((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                )}
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() =>
                setPaymentLines((prev) => [...prev, { method: 'qris', amount: '' }])
              }
            >
              <Plus className="mr-1 h-3 w-3" /> Add payment method
            </Button>

            {paid > 0 && outstanding > 0 && (
              <Row label="Outstanding" value={formatIdr(outstanding)} />
            )}
            {paid > 0 && outstanding === 0 && (
              <Row label="Change" value={formatIdr(changeDue)} bold />
            )}
            {err && (
              <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{err}</p>
            )}
            <Button
              className="w-full"
              size="lg"
              disabled={committing || cart.length === 0 || paid + 1e-6 < grandTotal}
              onClick={onCommit}
            >
              <Banknote className="mr-2 h-4 w-4" />
              {committing ? 'Committing…' : `Pay ${formatIdr(grandTotal)}`}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={bold ? 'font-medium' : 'text-muted-foreground'}>{label}</span>
      <span className={bold ? 'text-base font-semibold' : ''}>{value}</span>
    </div>
  );
}

function SetupCta({ href, label }: { href: string; label: string }) {
  return (
    <div className="mx-auto max-w-md">
      <Card>
        <CardHeader>
          <CardTitle>Setup needed</CardTitle>
        </CardHeader>
        <CardContent>
          <Link href={href} className="block">
            <Button className="w-full">{label}</Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

// 80mm thermal receipt. Hidden on screen (via the `print-receipt` utility class
// in globals.css); the @media print rule shows just this and hides everything
// else.
function PrintableReceipt({ receipt, outletName, outletCode }: PrintableReceiptProps) {
  const items = receipt.items;
  const date = receipt.paidAt ? new Date(receipt.paidAt) : new Date();

  return (
    <div className="print-receipt hidden text-black">
      <div className="text-center">
        <div className="text-base font-bold uppercase tracking-wide">{outletName}</div>
        <div className="text-[10px]">Outlet {outletCode}</div>
      </div>
      <div className="my-2 border-t border-dashed border-black" />
      <div className="text-[10px]">
        <div className="flex justify-between">
          <span>No:</span>
          <span className="font-mono">{receipt.receiptNumber}</span>
        </div>
        <div className="flex justify-between">
          <span>Tgl:</span>
          <span>{date.toLocaleString('id-ID')}</span>
        </div>
        <div className="flex justify-between">
          <span>Bayar:</span>
          <span className="uppercase">
            {(receipt.payments ?? []).map((p) => p.method).join(' + ') || '—'}
          </span>
        </div>
      </div>
      <div className="my-2 border-t border-dashed border-black" />
      <table className="w-full text-[11px]">
        <tbody>
          {items.map((i) => (
            <tr key={i.id} className="align-top">
              <td className="pr-1">
                <div>{i.name}</div>
                <div className="text-[10px]">
                  {Number(i.qty)} × {formatIdr(i.unitPrice)}
                </div>
              </td>
              <td className="whitespace-nowrap text-right font-mono">{formatIdr(i.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="my-2 border-t border-dashed border-black" />
      <div className="space-y-0.5 text-[11px]">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span className="font-mono">{formatIdr(receipt.subtotal)}</span>
        </div>
        <div className="flex justify-between">
          <span>PPN</span>
          <span className="font-mono">{formatIdr(receipt.taxTotal)}</span>
        </div>
        <div className="flex justify-between border-t border-black pt-0.5 text-sm font-bold">
          <span>TOTAL</span>
          <span className="font-mono">{formatIdr(receipt.grandTotal)}</span>
        </div>
        <div className="flex justify-between">
          <span>Bayar</span>
          <span className="font-mono">{formatIdr(receipt.paidTotal)}</span>
        </div>
        <div className="flex justify-between">
          <span>Kembali</span>
          <span className="font-mono">{formatIdr(receipt.changeDue)}</span>
        </div>
      </div>
      <div className="my-2 border-t border-dashed border-black" />
      <div className="text-center text-[10px]">
        Terima kasih · Semoga harimu menyenangkan
      </div>
      <div className="mt-1 text-center text-[9px] text-gray-600">Powered by KasirOS</div>
    </div>
  );
}
