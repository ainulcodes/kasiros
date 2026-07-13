// Money utilities (TECHNICAL_DESIGN §1.5 / ADR-004).
//
// All monetary columns are `numeric(18, 4)`. Application-side math will use
// dinero.js v2 with currency IDR (zero decimals for display, four decimals
// internally for `qty × unit_price` when qty is fractional, e.g. 0.0125 kg).
//
// `float` / `double` / `number` for money is forbidden — once we have actual
// finance code an ESLint rule will police this. For now this package owns the
// storage shape and the formatters.

import { numeric } from 'drizzle-orm/pg-core';

export const MONEY_PRECISION = 18;
export const MONEY_SCALE = 4;

// Drizzle column helper. Schema files declare `unitPrice: moneyColumn('unit_price')`.
export function moneyColumn(name: string) {
  return numeric(name, { precision: MONEY_PRECISION, scale: MONEY_SCALE });
}

// "85000" / "85000.5" / "85000.4321" → "85000.4321" (always 4 decimals, no padding).
// Throws on non-numeric or negative-with-no-allowance — callers state intent.
export type ParseOptions = { allowNegative?: boolean };

export function parseMoney(input: string | number, opts: ParseOptions = {}): string {
  const raw = typeof input === 'number' ? input.toString() : input.trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid money string: ${input}`);
  }
  if (!opts.allowNegative && raw.startsWith('-')) {
    throw new Error(`Negative money not allowed: ${input}`);
  }
  const [whole, frac = ''] = raw.split('.');
  const fracPadded = (frac + '0000').slice(0, MONEY_SCALE);
  return `${whole}.${fracPadded}`;
}

// IDR display: zero decimals, dot thousand-separator (Indonesian convention).
// "85000.5000" → "Rp 85.001"  (rounded half-to-even at the visible decimal)
const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

export function formatIdr(input: string | number): string {
  const n = typeof input === 'number' ? input : Number(input);
  if (!Number.isFinite(n)) {
    throw new Error(`Cannot format non-finite money value: ${input}`);
  }
  return idrFormatter.format(n);
}

// True if `parseMoney` would accept the value. Useful in request validation.
export function isValidMoney(input: unknown): input is string | number {
  try {
    parseMoney(input as string);
    return true;
  } catch {
    return false;
  }
}
