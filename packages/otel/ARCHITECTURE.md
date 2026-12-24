# `@nextrush/otel` Architecture

`@nextrush/otel` decouples signal collection (`@nextrush/telemetry`) from wire serialization, compression, and network transport through a normalized Intermediate Representation (IR) and pluggable strategy interfaces.

## Export Pipeline

```mermaid
flowchart LR
    Core["@nextrush/telemetry (SpanExportRecord / TelemetrySnapshot)"] --> IR["IR Mapper (OTEL_SEMCONV_SCHEMA_URL 1.31.0)"]
    IR --> Codec{"TelemetryWireCodec"}
    Codec -->|"http/protobuf (0-dep)"| Proto["otlpProtobufCodec (ProtoWriter Slab Pool)"]
    Codec -->|"http/json (0-dep)"| Json["otlpJsonCodec"]
    Proto --> Comp{"TelemetryCompressor"}
    Json --> Comp
    Comp --> Gzip["gzipCompressor (Web CompressionStream)"]
    Comp --> Id["identityCompressor"]
    Gzip --> Tx["TelemetryExporterTransport (createOtlpHttpTransport)"]
    Id --> Tx
    Tx -->|"415 sticky downgrade (auto)"| Json
    Tx -->|"429/502/503/504 backoff + jitter"| Collector["OTLP/HTTP Collector"]
```

## Modules

- `src/ir/{types.ts,mapper.ts}`: Maps `SpanExportRecord` and `TelemetrySnapshot` (plus `ExemplarRecord`s) into monomorphic `SpanBatchIR` and `MetricBatchIR` structures using OpenTelemetry Semantic Conventions `1.31.0`.
- `src/codec/proto-writer.ts`: Bounded zero-dependency proto3 wire encoder (`ProtoWriter` + `ProtoSlabPool`) with `TextEncoder.encodeInto()`, stack-based length-prefix backpatching, and `maxBytes`/`maxDepth` safety caps.
- `src/codec/{otlp-protobuf.ts,otlp-json.ts}`: Exact `ExportTraceServiceRequest` (`v1/traces`) and `ExportMetricsServiceRequest` (`v1/metrics`) encoders.
- `src/codec/otlp-protobuf.ts`: Exported Protobuf decoders enforce a 10-byte varint width, maximum nesting depth of 64, and a request-wide field budget of 10,000. Malformed input uses the `OTEL_PROTOBUF_*` error codes documented in the package README; these codes are the machine-readable decoder contract.
- `src/compress/gzip.ts`: Portable Web `CompressionStream('gzip')` and `identity` passthrough.
- `src/transport/otlp-http.ts`: Web `fetch` transport with `AbortSignal.timeout`, `Retry-After` parsing, and capped exponential backoff with jitter.
- `src/bridge/{otel-api.ts,deno-interop.ts}`: Lazy `@opentelemetry/api` context bridge and permission-safe `OTEL_DENO=true` `'enrich'` mode.
- `src/sink.ts`: `createOtelSink()` orchestrating bounded queuing, batching, compression, retries, and one-time sticky `415` protocol downgrade.
