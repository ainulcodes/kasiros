// TECHNICAL_DESIGN §9.10 — PPh 21 (employee income tax) calculator.
//
// Pure function. Reads no DB, throws on bad input, returns the full
// annualized + monthly breakdown so the payroll run can both post the journal
// and show the operator a working slip.
//
// PTKP table — 2024 per UU PPh:
//   TK/0 = 54_000_000          (single, no dependents)
//   TK/1 = 58_500_000          (single, 1 dependent)
//   TK/2 = 63_000_000
//   TK/3 = 67_500_000
//   K/0  = 58_500_000          (married — spouse counts as 1 dependent)
//   K/1  = 63_000_000          (married + 1 dependent)
//   K/2  = 67_500_000
//   K/3  = 72_000_000
//   K/I/0..3 = K-values + 54_000_000 (combined when both spouses work)
//
// Progressive brackets — 2024:
//   0           – 60_000_000    5%
//   60_000_001  – 250_000_000  15%
//   250_000_001 – 500_000_000  25%
//   500_000_001 – 5_000_000_000 30%
//   > 5_000_000_000             35%
//
// Biaya jabatan: min(5% * bruto setahun, 6_000_000).

export const PTKP_TABLE: Record<string, number> = {
  'TK/0':   54_000_000,
  'TK/1':   58_500_000,
  'TK/2':   63_000_000,
  'TK/3':   67_500_000,
  'K/0':    58_500_000,
  'K/1':    63_000_000,
  'K/2':    67_500_000,
  'K/3':    72_000_000,
  'K/I/0':  112_500_000,
  'K/I/1':  117_000_000,
  'K/I/2':  121_500_000,
  'K/I/3':  126_000_000
};

export type PphInput = {
  ptkpStatus: keyof typeof PTKP_TABLE | string;
  grossMonthly: number;             // basic salary + taxable allowances per month
  thr?: number;                     // tunjangan hari raya — added to annual
  bonus?: number;                   // bonus — added to annual
  // Iuran pensiun employee (JHT + Kesehatan employee portions) reduce the
  // taxable base before PTKP. Pass the *annualized* amounts.
  iuranPensiunAnnual?: number;
};

export type PphOutput = {
  brutoSetahun: number;
  biayaJabatan: number;             // min(5% × bruto, 6_000_000)
  iuranPensiun: number;
  netto: number;                    // bruto − biaya jabatan − iuran
  ptkp: number;
  pkp: number;                      // max(0, netto − PTKP), floored to thousand
  pph21Annual: number;
  pph21Monthly: number;             // annual / 12
};

const PROGRESSIVE = [
  { upTo:        60_000_000, rate: 0.05 },
  { upTo:       250_000_000, rate: 0.15 },
  { upTo:       500_000_000, rate: 0.25 },
  { upTo:     5_000_000_000, rate: 0.30 },
  { upTo: Number.POSITIVE_INFINITY,    rate: 0.35 }
];

function progressive(pkp: number): number {
  let remaining = pkp;
  let lastCap = 0;
  let total = 0;
  for (const bracket of PROGRESSIVE) {
    const span = bracket.upTo - lastCap;
    const taxed = Math.min(remaining, span);
    if (taxed <= 0) break;
    total += taxed * bracket.rate;
    remaining -= taxed;
    lastCap = bracket.upTo;
    if (remaining <= 0) break;
  }
  return total;
}

export function computePph21(input: PphInput): PphOutput {
  if (input.grossMonthly < 0) throw new Error('grossMonthly must be >= 0');
  const ptkp = PTKP_TABLE[input.ptkpStatus];
  if (ptkp === undefined) {
    throw new Error(`unknown PTKP status: ${input.ptkpStatus}`);
  }

  const brutoSetahun = input.grossMonthly * 12 + (input.thr ?? 0) + (input.bonus ?? 0);
  const biayaJabatan = Math.min(brutoSetahun * 0.05, 6_000_000);
  const iuranPensiun = Math.max(0, input.iuranPensiunAnnual ?? 0);
  const netto = brutoSetahun - biayaJabatan - iuranPensiun;
  // PKP is rounded DOWN to the nearest thousand per DJP convention.
  const pkp = Math.max(0, Math.floor((netto - ptkp) / 1000) * 1000);
  const pph21Annual = progressive(pkp);
  const pph21Monthly = pph21Annual / 12;

  return {
    brutoSetahun,
    biayaJabatan,
    iuranPensiun,
    netto,
    ptkp,
    pkp,
    pph21Annual,
    pph21Monthly
  };
}
