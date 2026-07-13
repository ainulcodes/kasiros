// OpenTelemetry boot — TECHNICAL_DESIGN §4.6.
//
// MUST be imported as the very first thing in `server.ts`, before any module that
// gets instrumented (fastify, pg, ioredis, etc.). Auto-instrumentations monkey-
// patch modules at require/import time.
//
// Local default: OTLP HTTP → Jaeger all-in-one at http://jaeger:4318. Cloud target:
// Cloud Trace via OpenTelemetry Collector. Both controlled by env vars; the SDK
// reads `OTEL_*` standard variables directly so we don't pass them in code.
//
// Gating: if `OTEL_EXPORTER_OTLP_ENDPOINT` is unset OR `OTEL_DISABLED=true`,
// tracing is a no-op. That keeps vitest and CI quiet — they don't have a Jaeger
// to talk to.

import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const disabled = process.env.OTEL_DISABLED === 'true';

if (endpoint && !disabled) {
  const sdk = new NodeSDK({
    resource: new Resource({
      [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME ?? 'kasiros-api',
      [ATTR_SERVICE_VERSION]: process.env.OTEL_SERVICE_VERSION ?? '0.1.0'
    }),
    traceExporter: new OTLPTraceExporter({
      url: `${endpoint.replace(/\/$/, '')}/v1/traces`
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // Fastify, pg, ioredis, http, dns, net are the high-value defaults.
        // Filesystem traces are noisy in dev; turn them off.
        '@opentelemetry/instrumentation-fs': { enabled: false },
        // Pino instrumentation injects trace_id / span_id into every log line —
        // gives us TECHNICAL_DESIGN §4.6's "correlated by trace_id" for free.
        '@opentelemetry/instrumentation-pino': { enabled: true }
      })
    ]
  });

  sdk.start();
  // eslint-disable-next-line no-console
  console.log(
    `[otel] tracing → ${endpoint} as service=${process.env.OTEL_SERVICE_NAME ?? 'kasiros-api'}`
  );

  // Best-effort flush on shutdown so we don't lose the last batch of spans.
  const shutdown = async () => {
    try {
      await sdk.shutdown();
    } catch {
      /* ignore */
    }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
