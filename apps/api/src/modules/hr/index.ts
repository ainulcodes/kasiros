// HR + Payroll engine — TECHNICAL_DESIGN §9.10 / §9.11.
//
// Done (financial-safety bar): employee master + Indonesian payroll run that
// computes PPh 21 (progressive brackets + PTKP) and BPJS (5 programs against
// rates table with effective dates) and posts ONE balanced journal:
//
//   Dr 6-1000 Gaji & Tunjangan = gross + employer BPJS
//       Cr 2-1200 Hutang PPh 21        = total withholding
//       Cr 2-1400 Hutang BPJS          = employer + employee combined
//       Cr 1-1000 Kas                  = net take-home
//
// Deferred (not bugs, scoping):
//   • Allowance / THR / bonus components in monthly run (calculator supports
//     them, the run path uses basic_salary only).
//   • December PPh 21 YTD correction.
//   • Salary slip PDF + bank payroll payment file.
//   • Termination workflows + final settlement.
//   • Per-tenant BPJS rate overrides via UI (rates are seeded as system
//     defaults; tenant-scoped overrides work at the DB level).

import type { FastifyInstance } from 'fastify';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { registerEmployeeRoutes } from './internal/employees.js';
import { registerPayrollRoutes } from './internal/payroll.js';
import { requireEngine } from '../../plugins/engine.js';

export const hrEngine = {
  id: 'hr' as const,
  name: 'HR + Payroll',
  dependsOn: ['finance'] as readonly string[],
  async register(fastify: FastifyInstance) {
    fastify.addHook('preHandler', requireEngine('hr'));
    await fastify.register(registerEmployeeRoutes);
    await fastify.register(registerPayrollRoutes);
  },
  async provision(_db: NodePgDatabase, _tenantId: string) {
    /* BPJS rates are seeded as system defaults at migration time —
       nothing tenant-specific to provision. */
  }
} as const;
