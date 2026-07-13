import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { requirePermission } from '../../../plugins/permissions.js';

// GET /v1/pos/reports/sales?date=YYYY-MM-DD&outlet_id=...
//
// Read-only summary used by the dashboard home. `date` defaults to today in UTC.
// Aggregates are computed at query time — fine for the hundreds-of-transactions
// scale a single tenant has today; if it slows down we'll materialise per-day
// rollups later.

type Row<T> = { rows: T[] };

export async function registerSalesReportRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/reports/sales',
    { preHandler: requirePermission('finance.report.read') },
    async (request) => {
      const q = request.query as { date?: string; outlet_id?: string };

      // Validate / default the date (UTC midnight bounds).
      const todayUtc = new Date().toISOString().slice(0, 10);
      const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : todayUtc;
      const start = `${date}T00:00:00Z`;
      const end = `${date}T23:59:59.999Z`;

      const outletFilter = q.outlet_id ? sql` AND outlet_id = ${q.outlet_id}` : sql``;
      const outletFilterTx = q.outlet_id
        ? sql` AND pos_transaction.outlet_id = ${q.outlet_id}`
        : sql``;

      // Totals across paid + refunded transactions for the day.
      const totalsResult = await request.db.execute<{
        tx_count: string;
        gross_revenue: string;
        tax_total: string;
      }>(sql`
        SELECT
          COUNT(*)::text                            AS tx_count,
          COALESCE(SUM(grand_total), 0)::text       AS gross_revenue,
          COALESCE(SUM(tax_total), 0)::text         AS tax_total
        FROM pos_transaction
        WHERE tenant_id = ${request.tenantId}
          AND status IN ('paid', 'partial_refunded', 'refunded')
          AND created_at >= ${start}
          AND created_at <= ${end}
          ${outletFilter}
      `);
      const totals = (totalsResult as Row<{
        tx_count: string;
        gross_revenue: string;
        tax_total: string;
      }>).rows?.[0] ?? { tx_count: '0', gross_revenue: '0', tax_total: '0' };

      // Refunds across the same day.
      const refundResult = await request.db.execute<{
        refund_count: string;
        refund_total: string;
      }>(sql`
        SELECT
          COUNT(*)::text                            AS refund_count,
          COALESCE(SUM(total_amount), 0)::text     AS refund_total
        FROM refund
        WHERE tenant_id = ${request.tenantId}
          AND created_at >= ${start}
          AND created_at <= ${end}
          ${outletFilter}
      `);
      const refundRow = (refundResult as Row<{
        refund_count: string;
        refund_total: string;
      }>).rows?.[0] ?? { refund_count: '0', refund_total: '0' };

      // Top 5 products by revenue.
      const topResult = await request.db.execute<{
        product_id: string;
        sku: string;
        name: string;
        qty_sold: string;
        revenue: string;
        tx_count: string;
      }>(sql`
        SELECT
          pti.product_id,
          pti.sku,
          pti.name,
          SUM(pti.qty)::text          AS qty_sold,
          SUM(pti.line_total)::text   AS revenue,
          COUNT(DISTINCT pti.transaction_id)::text AS tx_count
        FROM pos_transaction_item pti
        JOIN pos_transaction ON pos_transaction.id = pti.transaction_id
        WHERE pti.tenant_id = ${request.tenantId}
          AND pos_transaction.status IN ('paid', 'partial_refunded', 'refunded')
          AND pti.status = 'active'
          AND pos_transaction.created_at >= ${start}
          AND pos_transaction.created_at <= ${end}
          ${outletFilterTx}
        GROUP BY pti.product_id, pti.sku, pti.name
        ORDER BY SUM(pti.line_total) DESC
        LIMIT 5
      `);
      const topProducts = (topResult as Row<{
        product_id: string;
        sku: string;
        name: string;
        qty_sold: string;
        revenue: string;
        tx_count: string;
      }>).rows ?? [];

      const gross = Number(totals.gross_revenue);
      const refundTotal = Number(refundRow.refund_total);

      return {
        data: {
          date,
          outlet_id: q.outlet_id ?? null,
          tx_count: Number(totals.tx_count),
          gross_revenue: totals.gross_revenue,
          tax_total: totals.tax_total,
          refund_count: Number(refundRow.refund_count),
          refund_total: refundRow.refund_total,
          net_revenue: String(gross - refundTotal),
          avg_ticket:
            Number(totals.tx_count) > 0 ? String(gross / Number(totals.tx_count)) : '0',
          top_products: topProducts.map((p) => ({
            product_id: p.product_id,
            sku: p.sku,
            name: p.name,
            qty_sold: p.qty_sold,
            revenue: p.revenue,
            tx_count: Number(p.tx_count)
          }))
        }
      };
    }
  );
}
