import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { newId } from '@kasiros/ids';

// Seed master defaults so a newly-bootstrapped tenant can create a product
// immediately (department_id, category_id, default_unit_id, tax_class_id are
// required FKs).
//
// Idempotent: each insert uses `WHERE NOT EXISTS` so re-running the provisioner
// after the engine is enabled-disabled-re-enabled is safe.
export async function provisionMasterDefaults(db: NodePgDatabase, tenantId: string): Promise<void> {
  // Default tax class — PPN 11% (PRD §8.5.1).
  await db.execute(sql`
    INSERT INTO tax_class (id, tenant_id, name, rate, is_inclusive, is_default)
    SELECT ${newId()}, ${tenantId}, 'PPN 11%', 11.00, true, true
    WHERE NOT EXISTS (
      SELECT 1 FROM tax_class WHERE tenant_id = ${tenantId} AND is_default = true
    )
  `);

  // Default department + category. Tenants typically rename them via the UI later.
  const deptId = newId();
  await db.execute(sql`
    INSERT INTO department (id, tenant_id, name)
    SELECT ${deptId}, ${tenantId}, 'Default'
    WHERE NOT EXISTS (
      SELECT 1 FROM department
      WHERE tenant_id = ${tenantId} AND name = 'Default' AND deleted_at IS NULL
    )
  `);

  await db.execute(sql`
    INSERT INTO category (id, tenant_id, department_id, name)
    SELECT ${newId()}, ${tenantId},
           (SELECT id FROM department WHERE tenant_id = ${tenantId} AND name = 'Default' AND deleted_at IS NULL LIMIT 1),
           'Default'
    WHERE NOT EXISTS (
      SELECT 1 FROM category c
      JOIN department d ON c.department_id = d.id
      WHERE c.tenant_id = ${tenantId} AND c.name = 'Default' AND d.name = 'Default' AND c.deleted_at IS NULL
    )
  `);
}
