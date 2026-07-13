import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { requirePermission } from '../../../plugins/permissions.js';
import { fail, ERROR_CODES } from '../../../lib/errors.js';

// TECHNICAL_DESIGN §9.9 — Indonesian PPN engine.
//
// Scope (financial-safety bar):
//   • Read-only reports derived from existing posted journals — no new tables.
//     PPN Keluaran (output) lives in account 2-1100 credits, PPN Masukan
//     (input) lives in 1-1900 debits. Both already populated by POS commit /
//     refund / void (output) and inventory goods receipt (input).
//   • A per-period PPN summary (total output, total input, net payable).
//   • A per-source-document invoice list — every transaction or GRN that
//     contributed PPN to the period.
//   • An e-Faktur-shaped CSV export of output PPN for the period. The schema
//     follows DJP FK column order; for production submission this would still
//     need NSFP-allocated faktur numbers and the LT/OF companion files.
//
// Deferred (per TECHNICAL_DESIGN §9.9.1 / §9.10–§9.13):
//   • NSFP number-range allocation table + faktur_pajak_no assignment.
//   • Full LT (lawan transaksi) and OF (object faktur) CSV companion files.
//   • Customer NPWP capture at POS — `customer_id` column on pos_transaction
//     is unused today; once populated, the NPWP/NAMA columns below stop being
//     blank.
//   • PPh 21, BPJS, payroll integration — HR-engine dependent.

type Row<T> = { rows: T[] };

function periodBounds(q: { from?: string; to?: string; year?: string; month?: string }) {
  if (q.year && q.month) {
    const y = Number(q.year);
    const m = Number(q.month);
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const last = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { from: first, to: last };
  }
  const today = new Date();
  const monthFirst = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-01`;
  return {
    from: q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : monthFirst,
    to: q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : today.toISOString().slice(0, 10)
  };
}

const csvEscape = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function registerTaxRoutes(fastify: FastifyInstance) {
  // ── PPN summary ──────────────────────────────────────────────────────
  // Sums PPN keluaran (2-1100 credits) and PPN masukan (1-1900 debits) for
  // the period, computing net payable. Closing and reversing journals are
  // excluded — they neutralize the original posting and would double-count.
  fastify.get(
    '/tax/ppn/summary',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { from?: string; to?: string; year?: string; month?: string };
      const { from, to } = periodBounds(q);

      const totalsResult = await request.db.execute<{ output: string; input: string }>(sql`
        SELECT
          COALESCE(SUM(CASE WHEN a.code = '2-1100' THEN jl.credit ELSE 0 END), 0)::text AS output,
          COALESCE(SUM(CASE WHEN a.code = '1-1900' THEN jl.debit  ELSE 0 END), 0)::text AS input
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.journal_type NOT IN ('closing', 'reversing')
          AND j.date >= ${from}
          AND j.date <= ${to}
          AND a.code IN ('2-1100', '1-1900')
      `);
      const row = (totalsResult as Row<{ output: string; input: string }>).rows?.[0] ?? { output: '0', input: '0' };
      const output = Number(row.output);
      const input = Number(row.input);
      const net = output - input;

      return {
        data: {
          from, to,
          output_ppn: String(output),       // PPN keluaran (owed to DJP)
          input_ppn: String(input),         // PPN masukan (credit / refundable)
          net_payable: String(net),          // > 0 = pay DJP; < 0 = claim refund or credit forward
          status: net > 0 ? 'payable' : net < 0 ? 'refundable' : 'nil'
        }
      };
    }
  );

  // ── PPN invoice list ─────────────────────────────────────────────────
  // One row per source document that contributed PPN to the period.
  // direction = 'output' (POS transactions) or 'input' (goods receipts).
  fastify.get(
    '/tax/ppn/invoices',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as {
        from?: string; to?: string; year?: string; month?: string; direction?: 'output' | 'input'
      };
      const { from, to } = periodBounds(q);
      const wantOutput = q.direction !== 'input';
      const wantInput = q.direction !== 'output';

      type RawRow = {
        direction: string; journal_id: string; date: string; source_type: string;
        source_id: string; reference_no: string; description: string | null;
        ppn_amount: string;
      };

      const outputRes = wantOutput
        ? await request.db.execute<RawRow>(sql`
            SELECT
              'output'::text                            AS direction,
              j.id                                      AS journal_id,
              j.date::text                              AS date,
              j.source_type                             AS source_type,
              j.source_id                               AS source_id,
              j.reference_no                            AS reference_no,
              j.description                             AS description,
              COALESCE(SUM(jl.credit), 0)::text         AS ppn_amount
            FROM journal_line jl
            JOIN journal j ON j.id = jl.journal_id
            JOIN chart_of_account a ON a.id = jl.account_id
            WHERE j.tenant_id = ${request.tenantId}
              AND j.status = 'posted'
              AND j.journal_type NOT IN ('closing', 'reversing')
              AND j.date >= ${from} AND j.date <= ${to}
              AND a.code = '2-1100'
            GROUP BY j.id, j.date, j.source_type, j.source_id, j.reference_no, j.description
            HAVING COALESCE(SUM(jl.credit), 0) > 0
          `)
        : { rows: [] as RawRow[] };

      const inputRes = wantInput
        ? await request.db.execute<RawRow>(sql`
            SELECT
              'input'::text                             AS direction,
              j.id                                      AS journal_id,
              j.date::text                              AS date,
              j.source_type                             AS source_type,
              j.source_id                               AS source_id,
              j.reference_no                            AS reference_no,
              j.description                             AS description,
              COALESCE(SUM(jl.debit), 0)::text          AS ppn_amount
            FROM journal_line jl
            JOIN journal j ON j.id = jl.journal_id
            JOIN chart_of_account a ON a.id = jl.account_id
            WHERE j.tenant_id = ${request.tenantId}
              AND j.status = 'posted'
              AND j.journal_type NOT IN ('closing', 'reversing')
              AND j.date >= ${from} AND j.date <= ${to}
              AND a.code = '1-1900'
            GROUP BY j.id, j.date, j.source_type, j.source_id, j.reference_no, j.description
            HAVING COALESCE(SUM(jl.debit), 0) > 0
          `)
        : { rows: [] as RawRow[] };

      const rows = [
        ...((outputRes as Row<RawRow>).rows ?? []),
        ...((inputRes as Row<RawRow>).rows ?? [])
      ];
      rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

      return {
        data: {
          from, to,
          invoices: rows.map((r) => ({
            direction: r.direction,
            journal_id: r.journal_id,
            date: r.date,
            source_type: r.source_type,
            source_id: r.source_id,
            reference_no: r.reference_no,
            description: r.description,
            ppn_amount: String(Number(r.ppn_amount))
          }))
        }
      };
    }
  );

  // ── e-Faktur CSV export (output PPN only) ────────────────────────────
  // DJP's e-Faktur tool consumes a CSV in FK column order. We emit one FK
  // row per output PPN journal in the period. The schema is real (FK 4.0
  // column order); the data is the same data we already report at /summary
  // and /invoices, just formatted for DJP.
  //
  // IMPORTANT: production submission requires NSFP-allocated faktur numbers
  // (`NOMOR_FAKTUR`) — those come from DJP, not from us. This export leaves
  // that column blank with a hint in the header response so the operator
  // knows what's still missing. NPWP/NAMA are blank unless a customer is
  // attached to the source transaction (not yet wired through POS).
  fastify.get(
    '/tax/exports/efaktur.csv',
    { preHandler: requirePermission('finance.report.read') },
    async (request, reply) => {
      const q = request.query as { year?: string; month?: string };
      if (!q.year || !q.month || !/^\d{4}$/.test(q.year) || !/^\d{1,2}$/.test(q.month)) {
        return fail(reply, ERROR_CODES.VALIDATION, 'year + month query params required (e.g. ?year=2026&month=5)');
      }
      const { from, to } = periodBounds(q);
      const masa = String(Number(q.month));        // DJP masa pajak: 1..12, no leading zero
      const tahun = q.year;

      type RawRow = {
        date: string; reference_no: string; source_id: string;
        dpp: string; ppn: string;
        npwp: string | null; cust_name: string | null; cust_address: string | null;
        faktur_pajak_no: string | null;
      };

      // DPP for output sales = subtotal + service_charge − discount; we read it
      // off the source POS transaction. Source = transaction → pos_transaction.
      // LEFT JOIN customer so the FK row carries NPWP / NAMA / ALAMAT when a
      // customer was attached at POS (blank otherwise — walk-in sale).
      // faktur_pajak_no is set at POS commit when the customer has an NPWP and
      // an active NSFP range is available; populates NOMOR_FAKTUR.
      const result = await request.db.execute<RawRow>(sql`
        SELECT
          j.date::text                              AS date,
          j.reference_no                            AS reference_no,
          j.source_id                               AS source_id,
          (t.subtotal + t.service_charge - t.discount_total)::text AS dpp,
          COALESCE(SUM(jl.credit), 0)::text         AS ppn,
          c.npwp                                    AS npwp,
          c.name                                    AS cust_name,
          c.address                                 AS cust_address,
          t.faktur_pajak_no                         AS faktur_pajak_no
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        LEFT JOIN pos_transaction t ON t.id = j.source_id AND j.source_type = 'transaction'
        LEFT JOIN customer c ON c.id = t.customer_id AND c.deleted_at IS NULL
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.journal_type NOT IN ('closing', 'reversing')
          AND j.date >= ${from} AND j.date <= ${to}
          AND a.code = '2-1100'
        GROUP BY j.date, j.reference_no, j.source_id, t.subtotal, t.service_charge, t.discount_total,
                 c.npwp, c.name, c.address, t.faktur_pajak_no
        ORDER BY j.date, j.reference_no
      `);
      const rows = (result as Row<RawRow>).rows ?? [];

      // DJP e-Faktur 4.0 FK columns (truncated for the slice we can populate).
      // KD_JENIS_TRANSAKSI=04 → "PPN Keluaran tidak dipungut" placeholder.
      // FG_PENGGANTI=0 (not a replacement). UANG_MUKA fields zero.
      const header = [
        'FK', 'KD_JENIS_TRANSAKSI', 'FG_PENGGANTI', 'NOMOR_FAKTUR',
        'MASA_PAJAK', 'TAHUN_PAJAK', 'TANGGAL_FAKTUR',
        'NPWP', 'NAMA', 'ALAMAT_LENGKAP',
        'JUMLAH_DPP', 'JUMLAH_PPN', 'JUMLAH_PPNBM',
        'ID_KETERANGAN_TAMBAHAN', 'FG_UANG_MUKA',
        'UANG_MUKA_DPP', 'UANG_MUKA_PPN', 'UANG_MUKA_PPNBM',
        'REFERENSI', 'KODE_DOKUMEN_PENDUKUNG'
      ].join(',');

      // KD_JENIS_TRANSAKSI '01' = standard taxable sale to a PKP buyer.
      // (Previously the placeholder was '04'; we now own the NSFP layer and can
      // emit real numbers, so the production code is correct.)
      const body = rows
        .map((r) =>
          [
            'FK', '01', '0',
            csvEscape(r.faktur_pajak_no ?? ''),   // NOMOR_FAKTUR — assigned at POS commit; blank if NSFP exhausted
            masa, tahun, r.date,
            csvEscape(r.npwp ?? ''),             // NPWP from attached customer (blank for walk-in)
            csvEscape(r.cust_name ?? ''),        // NAMA
            csvEscape(r.cust_address ?? ''),     // ALAMAT_LENGKAP
            csvEscape(Number(r.dpp).toFixed(2)),
            csvEscape(Number(r.ppn).toFixed(2)),
            '0.00',                              // PPnBM (luxury tax) — not used in F&B
            '', '0',                             // ID_KETERANGAN_TAMBAHAN, FG_UANG_MUKA
            '0.00', '0.00', '0.00',
            csvEscape(r.reference_no),
            csvEscape(r.source_id)
          ].join(',')
        )
        .join('\n');

      // How many rows are still missing a faktur number? Operators must top
      // up NSFP before submission if this is non-zero.
      const missingFaktur = rows.filter((r) => !r.faktur_pajak_no).length;

      const csv = `${header}\n${body}${body ? '\n' : ''}`;
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="efaktur-${tahun}-${masa.padStart(2, '0')}.csv"`)
        .header('x-kasiros-efaktur-rows', String(rows.length))
        .header('x-kasiros-efaktur-missing-faktur', String(missingFaktur))
        .header('x-kasiros-efaktur-warning', missingFaktur > 0
          ? `${missingFaktur} of ${rows.length} rows missing NOMOR_FAKTUR - allocate more NSFP before DJP submission`
          : 'ok')
        .send(csv);
    }
  );

  // Helper: list available month buckets that have any PPN activity.
  fastify.get(
    '/tax/ppn/periods',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const result = await request.db.execute<{ year: string; month: string }>(sql`
        SELECT DISTINCT
          EXTRACT(YEAR  FROM j.date)::int::text AS year,
          EXTRACT(MONTH FROM j.date)::int::text AS month
        FROM journal_line jl
        JOIN journal j ON j.id = jl.journal_id
        JOIN chart_of_account a ON a.id = jl.account_id
        WHERE j.tenant_id = ${request.tenantId}
          AND j.status = 'posted'
          AND j.journal_type NOT IN ('closing', 'reversing')
          AND a.code IN ('2-1100', '1-1900')
        ORDER BY year DESC, month DESC
      `);
      const rows = (result as Row<{ year: string; month: string }>).rows ?? [];
      return {
        data: rows.map((r) => ({ year: Number(r.year), month: Number(r.month), label: `${r.year}-${r.month.padStart(2, '0')}` }))
      };
    }
  );

}
