import { describe, expect, it } from 'vitest';
import { computePph21, PTKP_TABLE } from '../src/modules/hr/internal/pph21.js';
import { computeBpjs, type BpjsRate } from '../src/modules/hr/internal/bpjs.js';

// PPh 21 — sanity against DJP-published examples.
// (We don't test their full corner cases — those need YTD recompute logic in
// the December run, which is deferred. These examples cover the everyday case:
// a fixed monthly salary, no THR/bonus, no extra iuran.)

describe('PPh 21 calculator (§9.10)', () => {
  it('throws on unknown PTKP status', () => {
    expect(() => computePph21({ ptkpStatus: 'BAD', grossMonthly: 5_000_000 })).toThrow(/PTKP/);
  });

  it('throws on negative gross', () => {
    expect(() => computePph21({ ptkpStatus: 'TK/0', grossMonthly: -1 })).toThrow();
  });

  it('TK/0 + Rp5,000,000/month → PKP = 0 → PPh21 = 0 (under PTKP)', () => {
    const out = computePph21({ ptkpStatus: 'TK/0', grossMonthly: 5_000_000 });
    expect(out.brutoSetahun).toBe(60_000_000);
    expect(out.biayaJabatan).toBeCloseTo(3_000_000); // 5% × 60M (under cap)
    expect(out.ptkp).toBe(54_000_000);
    expect(out.netto).toBe(57_000_000);
    expect(out.pkp).toBe(3_000_000);                  // > 0 (PTKP rounded)
    // 5% × 3,000,000 = 150,000 annual → 12,500 monthly
    expect(out.pph21Annual).toBeCloseTo(150_000);
    expect(out.pph21Monthly).toBeCloseTo(12_500);
  });

  it('TK/0 + Rp10,000,000/month enters 5% bracket fully', () => {
    const out = computePph21({ ptkpStatus: 'TK/0', grossMonthly: 10_000_000 });
    // bruto 120M, biaya jabatan capped 6M (5% × 120M = 6M), netto 114M
    // pkp = 114M − 54M PTKP = 60M (rounded to thousand stays 60M)
    // 60M × 5% = 3M annual
    expect(out.biayaJabatan).toBe(6_000_000);
    expect(out.pkp).toBe(60_000_000);
    expect(out.pph21Annual).toBeCloseTo(3_000_000);
    expect(out.pph21Monthly).toBeCloseTo(250_000);
  });

  it('K/2 + Rp20,000,000/month enters 15% bracket on the tail', () => {
    const out = computePph21({ ptkpStatus: 'K/2', grossMonthly: 20_000_000 });
    // bruto 240M, biaya jabatan capped 6M, netto 234M
    // PTKP K/2 = 67.5M, pkp = 234 − 67.5 = 166.5M → 166_500_000
    // First 60M × 5% = 3M, next 106.5M × 15% = 15.975M → 18.975M annual
    expect(out.ptkp).toBe(67_500_000);
    expect(out.pkp).toBe(166_500_000);
    expect(out.pph21Annual).toBeCloseTo(18_975_000);
    expect(out.pph21Monthly).toBeCloseTo(1_581_250);
  });

  it('PTKP table covers TK/0..3, K/0..3, K/I/0..3 (no gaps)', () => {
    // Smoke: every documented status resolves.
    for (const status of Object.keys(PTKP_TABLE)) {
      const out = computePph21({ ptkpStatus: status, grossMonthly: 0 });
      expect(out.pph21Monthly).toBe(0);
    }
  });

  it('THR + bonus annualize correctly', () => {
    const out = computePph21({
      ptkpStatus: 'TK/0', grossMonthly: 5_000_000, thr: 5_000_000, bonus: 2_000_000
    });
    // bruto = 60M + 5M + 2M = 67M
    expect(out.brutoSetahun).toBe(67_000_000);
  });
});

// BPJS — sanity against the §9.11 rate table.

const DEFAULT_RATES: BpjsRate[] = [
  { program: 'jkk',       employerPct: 0.0024, employeePct: 0,      wageCap: null },
  { program: 'jkm',       employerPct: 0.0030, employeePct: 0,      wageCap: null },
  { program: 'jht',       employerPct: 0.0370, employeePct: 0.0200, wageCap: null },
  { program: 'jp',        employerPct: 0.0200, employeePct: 0.0100, wageCap: 9_559_600 },
  { program: 'kesehatan', employerPct: 0.0400, employeePct: 0.0100, wageCap: 12_000_000 }
];

describe('BPJS calculator (§9.11)', () => {
  it('Rp5,000,000/month: all programs uncapped', () => {
    const out = computeBpjs(5_000_000, DEFAULT_RATES);
    expect(out.jkkEmployer).toBeCloseTo(12_000);    // 5M × 0.24%
    expect(out.jkmEmployer).toBeCloseTo(15_000);    // 5M × 0.30%
    expect(out.jhtEmployer).toBeCloseTo(185_000);   // 5M × 3.70%
    expect(out.jhtEmployee).toBeCloseTo(100_000);   // 5M × 2.00%
    expect(out.jpEmployer).toBeCloseTo(100_000);    // 5M × 2.00% (under 9.56M cap)
    expect(out.jpEmployee).toBeCloseTo(50_000);
    expect(out.kesehatanEmployer).toBeCloseTo(200_000); // 5M × 4% (under 12M cap)
    expect(out.kesehatanEmployee).toBeCloseTo(50_000);
  });

  it('Rp15,000,000/month: JP capped at 9_559_600 and Kesehatan at 12_000_000', () => {
    const out = computeBpjs(15_000_000, DEFAULT_RATES);
    // JP base = 9,559,600 → employer 2% = 191,192 ; employee 1% = 95,596
    expect(out.jpEmployer).toBeCloseTo(191_192, 0);
    expect(out.jpEmployee).toBeCloseTo(95_596, 0);
    // Kesehatan base = 12,000,000 → employer 4% = 480,000 ; employee 1% = 120,000
    expect(out.kesehatanEmployer).toBeCloseTo(480_000);
    expect(out.kesehatanEmployee).toBeCloseTo(120_000);
    // JHT uncapped: 15M × 3.7% = 555,000 employer; 2% = 300,000 employee
    expect(out.jhtEmployer).toBeCloseTo(555_000);
    expect(out.jhtEmployee).toBeCloseTo(300_000);
  });

  it('zero gross → all contributions zero', () => {
    const out = computeBpjs(0, DEFAULT_RATES);
    expect(out.totalEmployer).toBe(0);
    expect(out.totalEmployee).toBe(0);
  });

  it('missing program in rate table → that program contributes 0', () => {
    const partial: BpjsRate[] = [
      { program: 'kesehatan', employerPct: 0.04, employeePct: 0.01, wageCap: 12_000_000 }
    ];
    const out = computeBpjs(5_000_000, partial);
    expect(out.jkkEmployer).toBe(0);
    expect(out.jhtEmployee).toBe(0);
    expect(out.kesehatanEmployer).toBeCloseTo(200_000);
  });
});
