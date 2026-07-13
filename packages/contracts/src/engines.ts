// Engine catalog (ARCHITECTURE.md §1, Gap A).
//
// Each engine has an id, a list of engines it depends on (semantic — disabling
// inventory while pos is enabled is a config error, not a schema error), and a
// "side-car" flag for engines that consume events without participating in the
// commit pipeline (CRM, Defense, Executive, Knowledge Lock, Integration Hub, AI).

export const ENGINE_IDS = [
  'admin',          // platform surface — always present, not bought
  'master',         // Master Barang
  'inventory',      // Inventory Intelligence
  'pos',            // POS Core
  'finance',        // Finance + Tax
  'procurement',    // Procurement (Phase 3)
  'crm',            // CRM + Sales (Phase 2)
  'hr',             // HR + Payroll (Phase 3)
  'executive',      // CEO Dashboard (Phase 4)
  'defense',        // Anti-Fraud (Phase 4)
  'knowledge',      // Knowledge Lock (Phase 4)
  'integration'     // Integration Hub (Phase 5)
] as const;

export type EngineId = (typeof ENGINE_IDS)[number];

export type EngineMeta = {
  id: EngineId;
  name: string;
  dependsOn: readonly EngineId[];
  // Side-car engines integrate via outbox events only; they degrade gracefully when
  // their event sources are disabled.
  sideCar: boolean;
  // Default plan in which this engine ships.
  defaultPlan: 'starter' | 'pro' | 'enterprise' | null;
};

export const ENGINES: Record<EngineId, EngineMeta> = {
  admin:       { id: 'admin',       name: 'Admin',                dependsOn: [],                  sideCar: false, defaultPlan: null /* always */ },
  master:      { id: 'master',      name: 'Master Barang',        dependsOn: [],                  sideCar: false, defaultPlan: 'starter' },
  inventory:   { id: 'inventory',   name: 'Inventory',            dependsOn: ['master'],          sideCar: false, defaultPlan: 'pro' },
  pos:         { id: 'pos',         name: 'POS Core',             dependsOn: ['master'],          sideCar: false, defaultPlan: 'starter' },
  finance:     { id: 'finance',     name: 'Finance + Tax',        dependsOn: [],                  sideCar: false, defaultPlan: 'pro' },
  procurement: { id: 'procurement', name: 'Procurement',          dependsOn: ['master', 'inventory', 'finance'], sideCar: false, defaultPlan: 'enterprise' },
  crm:         { id: 'crm',         name: 'CRM + Sales',          dependsOn: [],                  sideCar: true,  defaultPlan: 'pro' },
  hr:          { id: 'hr',          name: 'HR + Payroll',         dependsOn: ['finance'],         sideCar: false, defaultPlan: 'enterprise' },
  executive:   { id: 'executive',   name: 'Executive Dashboard',  dependsOn: [],                  sideCar: true,  defaultPlan: 'enterprise' },
  defense:     { id: 'defense',     name: 'Anti-Fraud',           dependsOn: [],                  sideCar: true,  defaultPlan: 'enterprise' },
  knowledge:   { id: 'knowledge',   name: 'Knowledge Lock',       dependsOn: [],                  sideCar: true,  defaultPlan: 'enterprise' },
  integration: { id: 'integration', name: 'Integration Hub',      dependsOn: [],                  sideCar: true,  defaultPlan: 'enterprise' }
};

// Plan presets — these only define the default grant bundle on signup. Tenants can
// have engines added/removed individually via admin endpoints.
export const PLAN_GRANTS: Record<string, readonly EngineId[]> = {
  starter:    ['admin', 'master', 'pos'],
  pro:        ['admin', 'master', 'pos', 'inventory', 'finance', 'crm'],
  enterprise: [...ENGINE_IDS],
  // 'custom' has no preset — admin assigns grants explicitly.
  custom:     ['admin']
};

export function dependenciesOf(id: EngineId): readonly EngineId[] {
  return ENGINES[id].dependsOn;
}
