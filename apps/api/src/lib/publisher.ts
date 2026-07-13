// Publisher abstracts the event-bus transport so the outbox relay can be repointed
// without touching domain code.
//
// Local default: LogPublisher (structured JSON to stdout). Cloud target per
// TECHNICAL_DESIGN §4.4 is Google Pub/Sub via @google-cloud/pubsub. The shape of
// `DomainEvent` matches §4.4 so a future `PubSubPublisher` is a drop-in:
//
//   class PubSubPublisher implements Publisher {
//     constructor(private topicPrefix: string, private client = new PubSub()) {}
//     async publish(event: DomainEvent) {
//       await this.client
//         .topic(`${this.topicPrefix}.${event.type}`)
//         .publishMessage({ json: event, attributes: { tenant_id: event.tenant_id } });
//     }
//   }

export type DomainEvent = {
  id: string;
  type: string;
  tenant_id: string;
  occurred_at: string;
  payload: Record<string, unknown>;
  trace_id?: string;
};

export interface Publisher {
  publish(event: DomainEvent): Promise<void>;
}

export class LogPublisher implements Publisher {
  constructor(private log: { info: (obj: object, msg?: string) => void }) {}

  async publish(event: DomainEvent): Promise<void> {
    this.log.info({ event }, 'event.published');
  }
}
