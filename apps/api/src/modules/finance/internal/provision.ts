import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { newId } from '@kasiros/ids';

// TECHNICAL_DESIGN §9.3 — Default Indonesian SAK ETAP chart of accounts.
const DEFAULT_COA = [
  { code: '1-1000', name: 'Kas',                            type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1100', name: 'Kas Petty (per outlet)',         type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1200', name: 'Bank — BCA',                     type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1300', name: 'Bank — Mandiri',                 type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1400', name: 'Piutang Usaha (AR)',             type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1500', name: 'Persediaan Bahan Baku',          type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1600', name: 'Persediaan Barang Jadi',         type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-1900', name: 'PPN Masukan',                    type: 'asset',         normal: 'debit',  cf: 'operating' },
  { code: '1-2000', name: 'Aset Tetap',                     type: 'asset',         normal: 'debit',  cf: 'investing' },
  { code: '1-2100', name: 'Akumulasi Penyusutan',           type: 'contra_asset',  normal: 'credit', cf: 'investing' },
  { code: '2-1000', name: 'Hutang Usaha (AP)',              type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '2-1100', name: 'Hutang Pajak — PPN Keluaran',    type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '2-1200', name: 'Hutang Pajak — PPh 21',          type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '2-1300', name: 'Hutang Pajak — PPh 23',          type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '2-1400', name: 'Hutang BPJS',                    type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '2-2000', name: 'Pendapatan Diterima Dimuka',     type: 'liability',     normal: 'credit', cf: 'operating' },
  { code: '3-1000', name: 'Modal',                          type: 'equity',        normal: 'credit', cf: 'financing' },
  { code: '3-2000', name: 'Laba Ditahan',                   type: 'equity',        normal: 'credit', cf: 'financing' },
  { code: '4-1000', name: 'Pendapatan Penjualan — Food',    type: 'revenue',       normal: 'credit', cf: 'operating' },
  { code: '4-1100', name: 'Pendapatan Penjualan — Beverage',type: 'revenue',       normal: 'credit', cf: 'operating' },
  { code: '4-1200', name: 'Pendapatan Service Charge',      type: 'revenue',       normal: 'credit', cf: 'operating' },
  { code: '4-1300', name: 'Diskon Penjualan (contra)',      type: 'contra_revenue',normal: 'debit',  cf: 'operating' },
  { code: '4-1400', name: 'Refund Penjualan (contra)',      type: 'contra_revenue',normal: 'debit',  cf: 'operating' },
  { code: '5-1000', name: 'HPP — Food',                     type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '5-1100', name: 'HPP — Beverage',                 type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1000', name: 'Gaji & Tunjangan',               type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1100', name: 'Sewa',                           type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1200', name: 'Listrik, Air, Gas',              type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1300', name: 'Marketing',                      type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1400', name: 'Penyusutan',                     type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-1900', name: 'Kerugian Stok / Waste',          type: 'expense',       normal: 'debit',  cf: 'operating' },
  { code: '6-2000', name: 'Beban Pajak',                    type: 'expense',       normal: 'debit',  cf: 'operating' }
];

export async function provisionFinanceDefaults(db: NodePgDatabase, tenantId: string): Promise<void> {
  // Bulk-insert with ON CONFLICT DO NOTHING — safe to re-run.
  for (const acc of DEFAULT_COA) {
    await db.execute(sql`
      INSERT INTO chart_of_account
        (id, tenant_id, code, name, type, normal_balance, is_postable, is_system, cash_flow_class)
      VALUES (
        ${newId()}, ${tenantId}, ${acc.code}, ${acc.name}, ${acc.type}, ${acc.normal},
        true, true, ${acc.cf}
      )
      ON CONFLICT DO NOTHING
    `);
  }
}
