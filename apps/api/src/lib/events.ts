import { newId } from '@kasiros/ids';
import { eventOutbox } from '@kasiros/db';
import { EVENT_SCHEMAS, type EventName, type EventPayload } from '@kasiros/contracts';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

// Type-safe outbox enqueue. Validates the payload against the catalog schema
// in `packages/contracts/events.ts`. A malformed event throws — caller's request
// will roll back along with the rest of the tx.
export async function enqueueEvent<N extends EventName>(
  db: NodePgDatabase,
  tenantId: string,
  name: N,
  payload: EventPayload<N>
): Promise<void> {
  const schema = EVENT_SCHEMAS[name];
  schema.parse(payload);

  await db.insert(eventOutbox).values({
    id: newId(),
    tenantId,
    type: name,
    payload,
    occurredAt: new Date(),
    publishedAt: null
  });
}
