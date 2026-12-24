# @nextrush/otel

Zero-dependency hybrid OTLP Protobuf/JSON wire-codec, HTTP exporter transport,
lazy `@opentelemetry/api` bridge, and Deno `OTEL_DENO=true` native interop for
NextRush.

## Features

- **Zero third-party runtime dependencies:** Hand-written bounded proto3 encoder
  (`ProtoWriter`) over a pooled `Uint8Array` scratch slab using
  `TextEncoder.encodeInto()`.
- **Hybrid `protocol: 'auto'`:** Encodes `application/x-protobuf` in production
  and `application/json` in development, with one-time sticky HTTP `415`
  downgrade from `http/protobuf` to `http/json`.
- **Pluggable pipeline:** Swap `TelemetryWireCodec`, `TelemetryCompressor`
  (`gzipCompressor` via Web `CompressionStream('gzip')` or `identityCompressor`),
  and `TelemetryExporterTransport` (`createOtlpHttpTransport` via Web `fetch` +
  `AbortSignal.timeout`).
- **Pinned OTel SemConv `1.31.0`:** Emits `http.server.request.duration`,
  `http.server.active_requests`, `http.server.request.body.size`, and
  `http.server.response.body.size` with Exemplars.
- **Optional `@opentelemetry/api` & Deno interop:** Lazy `@opentelemetry/api`
  context sync and permission-safe `OTEL_DENO=true` `'enrich'` mode.

## Protobuf Decoder Limits and Errors

The exported OTLP Protobuf decoder accepts varints up to 10 bytes, nested
messages up to a depth of 64, and at most 10,000 fields per decoded request.
The field limit is shared across nested messages in one request. These limits
are part of the decoder contract; payloads outside them are rejected.

Malformed or over-limit input throws a structured `OtelError` carrying a
machine-readable `OTEL_PROTOBUF_*` code. The decoder uses these codes:

- `OTEL_PROTOBUF_INVALID_VARINT`
- `OTEL_PROTOBUF_TRUNCATED_VARINT`
- `OTEL_PROTOBUF_MAX_DEPTH_EXCEEDED`
- `OTEL_PROTOBUF_MAX_FIELDS_EXCEEDED`
- `OTEL_PROTOBUF_INVALID_TAG`
- `OTEL_PROTOBUF_TRUNCATED_FIXED64`
- `OTEL_PROTOBUF_INVALID_LENGTH`
- `OTEL_PROTOBUF_TRUNCATED_LENGTH_DELIMITED`
- `OTEL_PROTOBUF_UNSUPPORTED_WIRE_TYPE`
- `OTEL_PROTOBUF_INVALID_PACKED_FIELD`

Callers can branch on `error.code`; the error message is intended for
diagnosis and is not the stable identifier.

## Installation

```bash
pnpm add @nextrush/observe @nextrush/otel
```

Optional peer dependency for 3rd-party OTel instrumentation parenting:

```bash
pnpm add @opentelemetry/api
```

## Recommended: Zero-Config with `@nextrush/observe`

For most NextRush apps, you never call `@nextrush/otel` directly. Install `@nextrush/observe` (or `@nextrush/otel` alongside it) and `observe()` exports Traces, Metrics, and Logs via `OTEL_EXPORTER_OTLP_ENDPOINT` or `exportTo`:

```ts
import { createApp } from 'nextrush';
import { observe } from '@nextrush/observe';

const app = createApp({
  telemetry: observe({ service: 'billing-api', exportTo: 'http://localhost:4318' }),
});
```

## Standalone Quick Start (Level 2)

```typescript
import { createTelemetry } from '@nextrush/telemetry';
import { createOtelSink } from '@nextrush/otel';

const otelSink = createOtelSink({
  serviceName: 'billing-api',
  serviceVersion: '1.0.0',
  environment: 'production',
  endpoint: 'http://localhost:4318',
  protocol: 'auto',
  compression: 'gzip',
});

const tel = createTelemetry({
  serviceName: 'billing-api',
  sinks: [otelSink],
});

// Export metrics snapshot on a schedule or shutdown
await otelSink.exportMetrics(tel.snapshot());
await otelSink.shutdown(3000);
```

## License

MIT
