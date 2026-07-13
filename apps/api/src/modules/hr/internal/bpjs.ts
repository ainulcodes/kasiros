// TECHNICAL_DESIGN §9.11 — BPJS contribution calculator.
//
// Pure function. Takes a snapshot of the rates table (already filtered to
// rows in effect for the period) + the employee's monthly gross, returns
// the per-program employer/employee amounts.
//
// Rules:
//   • For each program, the contribution base = min(gross, wageCap ?? Infinity).
//   • JKK + JKM = employer only.
//   • JHT = employer 3.7% + employee 2% of gross (no cap).
//   • JP  = employer 2% + employee 1% of min(gross, 9_559_600).
//   • Kesehatan = employer 4% + employee 1% of min(gross, 12_000_000).
//
// The rate table can override any of these (e.g. JKK risk class 5 = 1.74%);
// the calculator just reads what it's given.

export type BpjsRate = {
  program: 'jkk' | 'jkm' | 'jht' | 'jp' | 'kesehatan';
  employerPct: number;
  employeePct: number;
  wageCap: number | null;
};

export type BpjsOutput = {
  jkkEmployer: number;
  jkmEmployer: number;
  jhtEmployer: number;
  jhtEmployee: number;
  jpEmployer: number;
  jpEmployee: number;
  kesehatanEmployer: number;
  kesehatanEmployee: number;
  totalEmployer: number;
  totalEmployee: number;
};

const ZERO_PROGRAM = { employerPct: 0, employeePct: 0, wageCap: null as number | null };

export function computeBpjs(grossMonthly: number, rates: readonly BpjsRate[]): BpjsOutput {
  if (grossMonthly < 0) throw new Error('grossMonthly must be >= 0');

  // Index rates by program. The most-recent effective row should already have
  // been selected by the caller; we just pick the first instance per program.
  const byProgram = new Map<string, BpjsRate>();
  for (const r of rates) {
    if (!byProgram.has(r.program)) byProgram.set(r.program, r);
  }
  const rate = (p: BpjsRate['program']) => byProgram.get(p) ?? { program: p, ...ZERO_PROGRAM };

  const compute = (r: ReturnType<typeof rate>) => {
    const base = r.wageCap !== null ? Math.min(grossMonthly, r.wageCap) : grossMonthly;
    return { employer: base * r.employerPct, employee: base * r.employeePct };
  };

  const jkk = compute(rate('jkk'));
  const jkm = compute(rate('jkm'));
  const jht = compute(rate('jht'));
  const jp = compute(rate('jp'));
  const kes = compute(rate('kesehatan'));

  const totalEmployer = jkk.employer + jkm.employer + jht.employer + jp.employer + kes.employer;
  const totalEmployee = jht.employee + jp.employee + kes.employee;

  return {
    jkkEmployer: jkk.employer,
    jkmEmployer: jkm.employer,
    jhtEmployer: jht.employer,
    jhtEmployee: jht.employee,
    jpEmployer: jp.employer,
    jpEmployee: jp.employee,
    kesehatanEmployer: kes.employer,
    kesehatanEmployee: kes.employee,
    totalEmployer,
    totalEmployee
  };
}
