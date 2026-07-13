import type { FastifyReply } from 'fastify';
import { ERROR_CODES, type ApiError, type ErrorCode } from '@kasiros/contracts';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  NO_TENANT_CLAIM: 401,
  FORBIDDEN: 403,
  ENGINE_NOT_ENTITLED: 403,
  VALIDATION: 400,
  NOT_FOUND: 404,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  INSUFFICIENT_STOCK: 422,
  SHIFT_CLOSED: 409,
  PERIOD_CLOSED: 409,
  INTERNAL: 500
};

export function fail(
  reply: FastifyReply,
  code: ErrorCode,
  message: string,
  details?: ApiError['details']
) {
  return reply.status(STATUS_BY_CODE[code]).send({ error: { code, message, details } });
}

export { ERROR_CODES };
