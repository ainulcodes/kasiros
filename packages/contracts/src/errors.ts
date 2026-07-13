// Error codes are stable, additive contracts shared by api / web / mobile.
// Per TECHNICAL_DESIGN §4.5 — never remove a code, only add. Renames are breaking.

export const ERROR_CODES = {
  // Authn / authz
  UNAUTHORIZED: 'UNAUTHORIZED',
  NO_TENANT_CLAIM: 'NO_TENANT_CLAIM',
  FORBIDDEN: 'FORBIDDEN',
  // Tenant has no active grant for the engine the route lives in.
  // Distinct from FORBIDDEN so the UI can show an "upgrade plan" CTA.
  ENGINE_NOT_ENTITLED: 'ENGINE_NOT_ENTITLED',

  // Validation
  VALIDATION: 'VALIDATION',
  NOT_FOUND: 'NOT_FOUND',

  // Idempotency (§4.3)
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_KEY_CONFLICT: 'IDEMPOTENCY_KEY_CONFLICT',

  // Domain (placeholder — populated as engines land)
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  SHIFT_CLOSED: 'SHIFT_CLOSED',
  PERIOD_CLOSED: 'PERIOD_CLOSED',

  // Catch-all
  INTERNAL: 'INTERNAL'
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export type ApiError = {
  code: ErrorCode;
  message: string;          // localized (id-ID by default per §4.5)
  message_en?: string;
  details?: Record<string, unknown>;
  trace_id?: string;
};

export type ApiErrorBody = { error: ApiError };
