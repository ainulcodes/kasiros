// Demo seed — bootstraps a realistic Indonesian coffee-shop tenant so every
// dashboard page has real numbers to look at.
//
// Builds:
//   • A real auth_user (email + password) via POST /v1/auth/signup so you can
//     log in via the regular /login form with NO JWT-pasting needed.
//   • 1 outlet (Warung Kopi Senja, Jakarta) + 1 warehouse (Dapur)
//   • 5 ingredients · 4 menu products with recipes
//   • 2 goods receipts — one COD (sets WAC), one NET term (populates AP)
//   • 1 open shift, varied sales (cash / qris / split / discount / refund)
//   • 1 manual journal: rent expense
//   • Master customer with NPWP + NSFP range allocation → 1 sale that consumes
//     a faktur number (so the e-Faktur CSV has a real NOMOR_FAKTUR row)
//   • Tax calendar override (SPT Tahunan placeholder)
//   • 2 employees + payroll period (open, not run by default — set RUN_PAYROLL=1
//     to actually post the payroll journal)
//
// At the end it prints the email + password the user can paste into /login.
//
// Run: API=http://localhost:4000 node scripts/seed-demo.mjs
// Optional: RUN_PAYROLL=1 node scripts/seed-demo.mjs  (also fires payroll)
//
// Not idempotent — every run creates a brand-new tenant. Safe to run multiple
// times; old tenants remain isolated by RLS.

import { randomBytes } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:4000';
const RUN_PAYROLL = process.env.RUN_PAYROLL === '1';

const tsBase = () => Date.now().toString(36).toUpperCase().padStart(10, '0');
const idGen = () => tsBase() + randomBytes(8).toString('hex').toUpperCase().slice(0, 16);

async function api(method, path, body, token) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = idGen();
  const res = await fetch(`${API}${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 204) return null;
  const respBody = await res.json().catch(() => null);
  if (res.status >= 400) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(respBody)}`);
  }
  return respBody;
}

const banner = (label) => console.log(`\n── ${label} ${'─'.repeat(Math.max(0, 60 - label.length))}`);
const log = (...args) => console.log('  ·', ...args);

// ──────────────────────────────────────────────────────────────────────────
// Self-hosted auth: signup + login — produces a real auth_user the operator
// can sign in as via the /login form.
// ──────────────────────────────────────────────────────────────────────────
banner('Auth account');
// A unique email per run so we never collide with an existing seeded user.
const stamp = Date.now().toString(36);
const email = `demo+${stamp}@kasiros.local`;
const password = 'demo-password-12345';

await api('POST', '/v1/auth/signup', {
  email, password, display_name: 'Demo Owner'
});
log(`signed up: ${email}`);
log(`password:  ${password}`);

const loginRes = await api('POST', '/v1/auth/login', { email, password });
const token = loginRes.data.token;
const tenantId = loginRes.data.active_tenant_id;
const userId = loginRes.data.user.id;
log(`logged in — auth-issued JWT (bootstrap tid: ${tenantId})`);

// ──────────────────────────────────────────────────────────────────────────
// Bootstrap tenant — same JWT, but now the tenant_user row gets created.
// ──────────────────────────────────────────────────────────────────────────
banner('Tenant');
// plan='enterprise' enables every engine including HR + Procurement.
await api('POST', '/v1/admin/tenants', { name: 'Warung Kopi Senja', plan: 'enterprise' }, token);
log(`tenant_id: ${tenantId}`);
log(`name: Warung Kopi Senja (plan: enterprise — all engines enabled)`);

// ──────────────────────────────────────────────────────────────────────────
// Optional: create a SEPARATE platform admin account (independent of the
// tenant user). Platform identities are strictly mutually exclusive with
// tenant memberships — the demo account above is a tenant OWNER, this one
// is a SaaS staff member.
//
//   PLATFORM_ROLE=PLATFORM_OWNER   — full platform access
//   PLATFORM_ROLE=PLATFORM_SUPPORT — support staff (suspend/reset)
//   PLATFORM_ROLE=PLATFORM_READONLY — read-only
// ──────────────────────────────────────────────────────────────────────────
const PLATFORM_ROLE = (process.env.PLATFORM_ROLE ?? '').trim();
let platformEmail = null;
let platformPassword = null;
let platformUserId = null;
if (PLATFORM_ROLE) {
  banner('Platform admin (separate account)');
  platformEmail = `platform+${stamp}@kasiros.local`;
  platformPassword = 'platform-password-12345';
  // Signup creates a fresh auth_user with NO tenant memberships.
  await api('POST', '/v1/auth/signup', {
    email: platformEmail,
    password: platformPassword,
    display_name: 'Platform Owner'
  });
  // Login to capture the auth_user.id.
  const platformLogin = await api('POST', '/v1/auth/login', {
    email: platformEmail, password: platformPassword
  });
  platformUserId = platformLogin.data.user.id;

  // First-PLATFORM_OWNER chicken-and-egg: there's no existing platform admin
  // to call POST /v1/platform/users/:id/roles, so we promote via direct DB
  // write. In production this becomes `pnpm platform:promote <email>` CLI.
  const { execSync } = await import('node:child_process');
  const dbUrl = process.env.MIGRATIONS_DATABASE_URL ??
    'postgres://postgres:postgres@localhost:5433/kasiros';
  execSync(
    `psql "${dbUrl}" -v ON_ERROR_STOP=1 -c "INSERT INTO platform_user_role (user_id, role_id) SELECT '${platformUserId}', id FROM platform_role WHERE code = '${PLATFORM_ROLE}' ON CONFLICT DO NOTHING"`,
    { stdio: 'inherit' }
  );
  log(`email:    ${platformEmail}`);
  log(`password: ${platformPassword}`);
  log(`granted:  ${PLATFORM_ROLE}`);
  log(`(this account has NO tenant access — strictly platform-only)`);
}

// ──────────────────────────────────────────────────────────────────────────
// Outlet + warehouse
// ──────────────────────────────────────────────────────────────────────────
banner('Outlet + warehouse');
const outlet = (await api('POST', '/v1/pos/outlets', {
  code: 'JKT-SUDIRMAN',
  name: 'Sudirman',
  // 5% service charge so a couple of sales show non-zero serviceCharge.
  service_charge_pct: '5'
}, token)).data;
log(`outlet: ${outlet.code} — ${outlet.name} (service_charge 5%)`);

const warehouse = (await api('POST', '/v1/inventory/warehouses', {
  outlet_id: outlet.id, code: 'DAPUR', name: 'Dapur'
}, token)).data;
log(`warehouse: ${warehouse.code} — ${warehouse.name}`);

// ──────────────────────────────────────────────────────────────────────────
// Ingredients (lookup unit ids first)
// ──────────────────────────────────────────────────────────────────────────
banner('Ingredients');
const units = (await api('GET', '/v1/master/units', null, token)).data;
const u = (code) => {
  const found = units.find((x) => x.code === code);
  if (!found) throw new Error(`unit ${code} not seeded`);
  return found.id;
};

const ingredientSpecs = [
  { sku: 'SUSU-FC',  name: 'Susu Full Cream',  unit: 'ml' },
  { sku: 'KOPI-AR',  name: 'Biji Kopi Arabika', unit: 'g' },
  { sku: 'GULA-PSR', name: 'Gula Pasir',       unit: 'g' },
  { sku: 'ES-BATU',  name: 'Es Batu',          unit: 'g' },
  { sku: 'SIR-VAN',  name: 'Sirup Vanilla',    unit: 'ml' }
];
const ingredients = {};
for (const spec of ingredientSpecs) {
  const ing = (await api('POST', '/v1/inventory/ingredients', {
    sku: spec.sku, name: spec.name, stock_unit_id: u(spec.unit)
  }, token)).data;
  ingredients[spec.sku] = { ...ing, unitCode: spec.unit };
  log(`ingredient: ${ing.sku} — ${ing.name} (${spec.unit})`);
}

// ──────────────────────────────────────────────────────────────────────────
// Goods receipts — first cod (sets WAC), second net (populates AP)
// ──────────────────────────────────────────────────────────────────────────
banner('Goods receipts');
const grn1 = await api('POST', '/v1/inventory/goods-receipts', {
  supplier_name: 'PT Anugerah Susu',
  reference_no: 'AS-2026-0042',
  terms: 'cod',
  ppn_pct: '0',
  notes: 'Pengiriman pertama bulan ini',
  lines: [
    { ingredient_id: ingredients['SUSU-FC'].id,  warehouse_id: warehouse.id, qty: '20000', unit_cost: '20'  }, // 20L susu @ Rp20/ml
    { ingredient_id: ingredients['KOPI-AR'].id,  warehouse_id: warehouse.id, qty: '5000',  unit_cost: '350' }, // 5kg kopi @ Rp350/g
    { ingredient_id: ingredients['GULA-PSR'].id, warehouse_id: warehouse.id, qty: '10000', unit_cost: '15'  }, // 10kg gula @ Rp15/g
    { ingredient_id: ingredients['ES-BATU'].id,  warehouse_id: warehouse.id, qty: '30000', unit_cost: '2'   }, // 30kg es @ Rp2/g
    { ingredient_id: ingredients['SIR-VAN'].id,  warehouse_id: warehouse.id, qty: '2000',  unit_cost: '80'  }  // 2L sirup @ Rp80/ml
  ]
}, token);
log(`GRN cod #1: total ${grn1.data.total} → posted purchase journal`);

const grn2 = await api('POST', '/v1/inventory/goods-receipts', {
  supplier_name: 'CV Kopi Nusantara',
  reference_no: 'KN-2026-0019',
  terms: 'net',
  ppn_pct: '11',
  notes: 'Top-up biji kopi premium, 30-hari tempo',
  lines: [
    { ingredient_id: ingredients['KOPI-AR'].id, warehouse_id: warehouse.id, qty: '3000', unit_cost: '420' }
  ]
}, token);
log(`GRN net #2: subtotal ${grn2.data.subtotal} + PPN ${grn2.data.ppnAmount} = ${grn2.data.total}`);

// ──────────────────────────────────────────────────────────────────────────
// Products + recipes
// ──────────────────────────────────────────────────────────────────────────
banner('Products + recipes');
const productSpecs = [
  {
    sku: 'MENU-ESPRESSO', name: 'Espresso', price: '25000',
    recipe: [
      { ing: 'KOPI-AR',  qty: '18', unit: 'g' }
    ]
  },
  {
    sku: 'MENU-LATTE', name: 'Latte', price: '38000',
    recipe: [
      { ing: 'KOPI-AR',  qty: '18',  unit: 'g'  },
      { ing: 'SUSU-FC',  qty: '180', unit: 'ml' }
    ]
  },
  {
    sku: 'MENU-CAPP', name: 'Cappuccino', price: '38000',
    recipe: [
      { ing: 'KOPI-AR',  qty: '18',  unit: 'g'  },
      { ing: 'SUSU-FC',  qty: '120', unit: 'ml' }
    ]
  },
  {
    sku: 'MENU-VANLAT', name: 'Vanilla Latte', price: '45000',
    recipe: [
      { ing: 'KOPI-AR',  qty: '18',  unit: 'g'  },
      { ing: 'SUSU-FC',  qty: '180', unit: 'ml' },
      { ing: 'SIR-VAN',  qty: '15',  unit: 'ml' },
      { ing: 'GULA-PSR', qty: '5',   unit: 'g'  }
    ]
  }
];
const products = {};
for (const spec of productSpecs) {
  const product = (await api('POST', '/v1/master/products', {
    sku: spec.sku, name: spec.name, base_price: spec.price
  }, token)).data;
  products[spec.sku] = product;

  await api('POST', '/v1/inventory/recipes', {
    product_id: product.id,
    yield_qty: '1',
    yield_unit_id: u('g'),  // recipe yield unit is symbolic for these
    ingredients: spec.recipe.map((r) => ({
      ingredient_id: ingredients[r.ing].id, qty: r.qty, unit_id: u(r.unit)
    }))
  }, token);
  log(`product: ${spec.sku} — ${spec.name} @ Rp${Number(spec.price).toLocaleString('id-ID')} (recipe ${spec.recipe.length} ingredients)`);
}

// ──────────────────────────────────────────────────────────────────────────
// Open shift
// ──────────────────────────────────────────────────────────────────────────
banner('Shift');
const shift = (await api('POST', '/v1/pos/shifts:open', {
  outlet_id: outlet.id, opening_float: '200000'
}, token)).data;
log(`shift open: opening_float Rp200,000`);

// ──────────────────────────────────────────────────────────────────────────
// Sales — varied so the dashboard isn't monotonous
// ──────────────────────────────────────────────────────────────────────────
banner('Sales');
const commit = (payload) =>
  api('POST', '/v1/pos/transactions:commit', { outlet_id: outlet.id, shift_id: shift.id, warehouse_id: warehouse.id, ...payload }, token);

// 1) Single espresso, cash exact
let tx = await commit({
  items: [{ product_id: products['MENU-ESPRESSO'].id, qty: '1' }],
  payment: { method: 'cash', amount: '25000' }
});
log(`sale ${tx.data.receiptNumber}: 1× Espresso (cash exact)`);

// 2) Latte + Cappuccino, qris exact
tx = await commit({
  items: [
    { product_id: products['MENU-LATTE'].id, qty: '1' },
    { product_id: products['MENU-CAPP'].id, qty: '1' }
  ],
  payment: { method: 'qris', amount: '76000' }
});
log(`sale ${tx.data.receiptNumber}: Latte + Cappuccino (qris)`);

// 3) Big order, split payment cash + qris, with service charge (outlet default 5%)
tx = await commit({
  items: [
    { product_id: products['MENU-VANLAT'].id, qty: '2' },
    { product_id: products['MENU-LATTE'].id,  qty: '1' }
  ],
  payments: [
    { method: 'cash', amount: '60000' },
    { method: 'qris', amount: '80000' }
  ]
});
log(`sale ${tx.data.receiptNumber}: 2× Vanilla Latte + Latte (split cash+qris, +5% service)`);

// 4) Discounted morning special
tx = await commit({
  items: [
    { product_id: products['MENU-CAPP'].id, qty: '3' }
  ],
  payment: { method: 'cash', amount: '110000' },
  discount_amount: '10000'
});
log(`sale ${tx.data.receiptNumber}: 3× Cappuccino with Rp10,000 discount`);

// 5) Espresso + Latte, ewallet, overpay (change)
tx = await commit({
  items: [
    { product_id: products['MENU-ESPRESSO'].id, qty: '1' },
    { product_id: products['MENU-LATTE'].id,    qty: '1' }
  ],
  payment: { method: 'ewallet', amount: '100000' }
});
log(`sale ${tx.data.receiptNumber}: Espresso + Latte (ewallet, change ${tx.data.changeDue})`);

// 6) Refund the first transaction's espresso (full)
const espressoTx = (await api('GET', `/v1/pos/transactions?status=paid`, null, token)).data
  .find((t) => t.receiptNumber && t.grandTotal === '25000.0000');
if (espressoTx) {
  const items = (await api('GET', `/v1/pos/transactions/${espressoTx.id}`, null, token)).data.items;
  await api('POST', `/v1/pos/transactions/${espressoTx.id}/refund`, {
    items: items.map((it) => ({ transaction_item_id: it.id, qty: it.qty, return_to_stock: true })),
    reason: 'Wrong shot pulled', warehouse_id: warehouse.id
  }, token);
  log(`refund: ${espressoTx.receiptNumber} (full refund of espresso, stock returned)`);
}

// 7) Pay-out from cash drawer — buy ice from the convenience store
await api('POST', `/v1/pos/shifts/${shift.id}/cash-movements`, {
  type: 'pay_out', amount: '15000', reason: 'Beli es batu cadangan'
}, token);
log(`cash drawer: pay_out Rp15,000 (es batu)`);

// ──────────────────────────────────────────────────────────────────────────
// Manual journal — book this month's rent expense (not yet paid in cash)
// ──────────────────────────────────────────────────────────────────────────
banner('Manual journal');
const coa = (await api('GET', '/v1/finance/chart-of-accounts', null, token)).data;
const rent = coa.find((a) => a.code === '6-1100');
const ap = coa.find((a) => a.code === '2-1000');
await api('POST', '/v1/finance/journals/manual', {
  description: 'Sewa kios bulan ini',
  lines: [
    { account_id: rent.id, debit: '8000000',  description: 'Sewa Sudirman' },
    { account_id: ap.id,   credit: '8000000', description: 'Hutang sewa' }
  ]
}, token);
log(`posted: Dr Sewa Rp8,000,000 ; Cr Hutang Usaha Rp8,000,000`);

// ──────────────────────────────────────────────────────────────────────────
// Master customer with NPWP — needed for faktur assignment at POS commit
// ──────────────────────────────────────────────────────────────────────────
banner('Customer (NPWP)');
const customer = (await api('POST', '/v1/master/customers', {
  code: 'CUST-PT-MITRA',
  name: 'PT Mitra Bisnis',
  npwp: '012345678901000',
  address: 'Jl. Jenderal Sudirman Kav. 21, Jakarta',
  phone: '021-555-0100'
}, token)).data;
log(`customer: ${customer.code} — ${customer.name} (NPWP ${customer.npwp})`);

// ──────────────────────────────────────────────────────────────────────────
// NSFP allocation — DJP-issued faktur number range
// ──────────────────────────────────────────────────────────────────────────
banner('NSFP allocation');
const thisYear = new Date().getUTCFullYear();
const nsfp = (await api('POST', '/v1/finance/tax/nsfp', {
  branch_code: '000',
  year: thisYear,
  start_no: 1,
  end_no: 100,
  notes: 'Seed range — first 100 faktur numbers for the demo period'
}, token)).data;
log(`NSFP range: 000-${String(thisYear).slice(-2)} #1..100 (id ${nsfp.id.slice(-8)})`);

// ──────────────────────────────────────────────────────────────────────────
// One more sale — this one carries the NPWP customer so it consumes a
// faktur number. The e-Faktur CSV download will now have a real NOMOR_FAKTUR.
// ──────────────────────────────────────────────────────────────────────────
banner('Sale with NPWP customer (consumes 1 NSFP)');
const corpSale = await commit({
  customer_id: customer.id,
  items: [
    { product_id: products['MENU-LATTE'].id,  qty: '4' },
    { product_id: products['MENU-CAPP'].id,   qty: '4' }
  ],
  payment: { method: 'qris', amount: '304000' }
});
log(`sale ${corpSale.data.receiptNumber}: PT Mitra Bisnis order — faktur ${corpSale.data.fakturPajakNo ?? '(none assigned)'}`);

// ──────────────────────────────────────────────────────────────────────────
// Tax calendar override — SPT Tahunan placeholder
// ──────────────────────────────────────────────────────────────────────────
banner('Tax calendar override');
const sptDueYear = thisYear + 1;
await api('POST', '/v1/finance/tax/calendar', {
  due_date: `${sptDueYear}-03-31`,
  category: 'spt',
  title: 'SPT Tahunan PPh Badan',
  notes: 'Deadline laporan tahunan — siapkan dokumen mulai Februari'
}, token);
log(`tax calendar: SPT Tahunan PPh Badan due ${sptDueYear}-03-31`);

// ──────────────────────────────────────────────────────────────────────────
// HR — employees + payroll period (run only if RUN_PAYROLL=1 so the demo
// books stay clean by default)
// ──────────────────────────────────────────────────────────────────────────
banner('HR — employees');
const employeeSpecs = [
  {
    code: 'EMP-001', name: 'Budi Santoso',
    nik: '3171234567890001', npwp: '098765432101000',
    ptkp_status: 'K/1', basic_salary: '7500000',
    bank_name: 'BCA', bank_account_no: '1234567890',
    email: 'budi@warungkopisenja.id', phone: '0812-1234-5678',
    joined_at: '2025-01-15'
  },
  {
    code: 'EMP-002', name: 'Siti Aminah',
    nik: '3171234567890002',
    ptkp_status: 'TK/0', basic_salary: '5500000',
    bank_name: 'Mandiri', bank_account_no: '9876543210',
    email: 'siti@warungkopisenja.id', phone: '0813-9876-5432',
    joined_at: '2025-03-01'
  }
];
for (const spec of employeeSpecs) {
  const emp = (await api('POST', '/v1/hr/employees', spec, token)).data;
  log(`employee: ${emp.code} — ${emp.name} (PTKP ${emp.ptkpStatus}, gaji Rp${Number(emp.basicSalary).toLocaleString('id-ID')})`);
}

const now = new Date();
const periodYear = now.getUTCFullYear();
const periodMonth = now.getUTCMonth() + 1;
const period = (await api('POST', '/v1/hr/payroll/periods', {
  year: periodYear, month: periodMonth
}, token)).data;
log(`payroll period: ${periodYear}-${String(periodMonth).padStart(2, '0')} (status: ${period.status})`);

if (RUN_PAYROLL) {
  const run = (await api('POST', `/v1/hr/payroll/periods/${period.id}/run`, {}, token)).data;
  log(`payroll RUN: gross ${run.totalGross} · PPh21 ${run.totalPph21} · BPJS-er ${run.totalBpjsEmployer} · net ${run.totalNet}`);
} else {
  log('payroll: NOT run (set RUN_PAYROLL=1 to post the payroll journal)');
}

// ──────────────────────────────────────────────────────────────────────────
// Done — print credentials
// ──────────────────────────────────────────────────────────────────────────
banner('Done — credentials');
console.log(`
  ── Tenant account (Business Operations) ─────────────────────
  email:       ${email}
  password:    ${password}
  tenant_id:   ${tenantId}
  role:        OWNER (full access to Warung Kopi Senja)
  plan:        enterprise
  outlet:      ${outlet.code}
  → log in → land in / → real data on every tenant dashboard
${platformEmail ? `
  ── Platform account (SaaS Management) ───────────────────────
  email:       ${platformEmail}
  password:    ${platformPassword}
  role:        ${PLATFORM_ROLE}
  → log in → land in /platform → manage ALL tenants
  (This account has NO tenant access — that's the whole point)
` : `
  Tip: PLATFORM_ROLE=PLATFORM_OWNER node scripts/seed-demo.mjs
       also creates a separate platform admin account.
`}
  Direct API access (24h JWT for the tenant account):
    curl -H 'Authorization: Bearer ${token.slice(0, 30)}...' \\
         ${API}/v1/finance/tax/ppn/summary
`);
