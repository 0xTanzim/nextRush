# runtime-capability-negotiation

## Purpose

The requirement that runtime-varying behavior is decided by negotiated `RuntimeCapabilities`
(never by runtime identity), including graceful degradation, explicit refusal, unknown-runtime
probing, and named `CapabilityProfile`s per runtime.

## Requirements

### Requirement: Capability decisions use negotiated capabilities
Runtime-varying behavior SHALL be decided by querying `RuntimeCapabilities` (via `getRuntimeCapabilities()`), never by branching on runtime identity. Runtime-identity branching for a capability decision is forbidden in every syntactic form — equality (`runtime === '<name>'` / `!==`), a `switch` on the runtime name, and prefix/membership tests (`runtime.startsWith('<name>')`, `[...].includes(runtime)`) against runtime-name literals. Branching on runtime identity is permitted ONLY for genuine platform-specific optimizations, which MUST be explicitly annotated as capability-exempt. The capability-*producing* mapping in `capabilitiesFor()` (which maps runtime names to capability data, not a runtime decision) is exempt by design.

#### Scenario: Capability-gated feature checks a capability
- **WHEN** code needs filesystem, Node streams, WebSocket, or `crypto.subtle`
- **THEN** it queries the corresponding `RuntimeCapabilities` flag and does not compare `runtime` to a name

#### Scenario: Lint rejects runtime-identity capability branching
- **WHEN** source contains `runtime === 'node'` (or any runtime name) used for a capability decision without a capability-exempt annotation
- **THEN** the lint rule reports an error and CI fails

#### Scenario: Lint rejects a switch on runtime identity
- **WHEN** source uses `switch (runtime)` with `case '<name>'` arms to make a capability decision without a capability-exempt annotation
- **THEN** the lint rule reports an error and CI fails

#### Scenario: Lint rejects prefix/membership runtime-identity tests
- **WHEN** source uses `runtime.startsWith('<name>')` or `[...].includes(runtime)` against runtime-name literals for a capability decision without a capability-exempt annotation
- **THEN** the lint rule reports an error and CI fails

#### Scenario: Annotated optimization is allowed
- **WHEN** a runtime-identity branch is annotated as a platform-specific optimization (capability-exempt with a reason)
- **THEN** the lint rule permits it

#### Scenario: Capability-producing switch is not flagged
- **WHEN** the lint rule scans the `capabilitiesFor()` switch that maps runtime names to capability data
- **THEN** it does not flag it, because it produces capability data rather than making a capability decision

### Requirement: Graceful degradation or explicit refusal
When a required capability is absent, capability code SHALL either degrade gracefully or refuse with a clear, typed error. It MUST NOT crash the process or fail silently.

#### Scenario: Missing capability degrades
- **WHEN** cancellation-signal support is unavailable on a runtime
- **THEN** the feature degrades (logs and continues) rather than throwing an unhandled error

#### Scenario: Missing capability refuses clearly
- **WHEN** a filesystem-dependent middleware runs on an edge runtime without a filesystem
- **THEN** it refuses with an explicit, typed error naming the missing capability

### Requirement: Unknown runtimes work via probing
An unknown runtime that supports the WinterCG Minimum Common Web Platform API SHALL be supported with no code change, via feature-detected `probeCapabilities()`.

#### Scenario: Unknown Web-standard runtime is served
- **WHEN** the runtime is unrecognized by `detectRuntime()` but exposes `Request`/`Response`/`ReadableStream`/`AbortSignal`/`crypto.subtle`
- **THEN** `probeCapabilities()` returns the correct capability set and the request pipeline runs unchanged

### Requirement: Named capability profiles
The runtime SHALL expose a named `CapabilityProfile` per known runtime (at minimum Node, Bun, Deno, Cloudflare, Lambda), each a documented view derived from `capabilitiesFor()` — not hand-maintained duplicate constants. Profiles are capability *data* for defaults, documentation, and debugging; they MUST NOT be used to branch capability *decisions* (which remain governed by `getRuntimeCapabilities()`).

#### Scenario: Profile reflects the capability matrix
- **WHEN** `capabilitiesFor('cloudflare')` reports no filesystem and web-streams support
- **THEN** the exported `CloudflareProfile` shows `filesystem: false` and `webStreams: true`, matching the source of truth

#### Scenario: Unknown runtime gets a probed profile
- **WHEN** a profile is requested for an unrecognized runtime
- **THEN** it is built from `probeCapabilities()` rather than a hardcoded table

#### Scenario: Profiles do not become a runtime-identity branch
- **WHEN** the lint rule scans capability decisions
- **THEN** reading a `CapabilityProfile` for display/defaults is permitted, but branching logic on runtime identity still fails the rule

### Requirement: Transport capability flags are negotiated, not asserted
`RuntimeCapabilities` SHALL include `secureServing: boolean` and `http2: boolean` flags, produced by `capabilitiesFor()`/`probeCapabilities()` per runtime — the same negotiation mechanism as every existing capability flag. Neither flag MAY be hardcoded `true` for a runtime without empirical verification that the runtime's native serving primitive actually negotiates the corresponding transport.

#### Scenario: Node reports secureServing and http2 once implemented
- **WHEN** `capabilitiesFor('node')` is queried after Node's TLS/ALPN path ships
- **THEN** it reports `secureServing: true` and `http2: true`, matching `node:http2`'s actual ALPN negotiation behavior

#### Scenario: A runtime without verified HTTP/2 support reports false, not true
- **WHEN** a runtime's native serving primitive has not been empirically confirmed to negotiate HTTP/2 (e.g., `Bun.serve()`'s TLS path pending verification)
- **THEN** `capabilitiesFor()` reports `http2: false` for that runtime rather than assuming parity with another runtime

#### Scenario: Named capability profiles expose the new flags
- **WHEN** a `CapabilityProfile` (e.g. `NodeProfile`, `DenoProfile`) is read for documentation or defaults
- **THEN** it includes `secureServing` and `http2`, derived from `capabilitiesFor()` and not hand-maintained separately

#### Scenario: Application code queries the capability, never runtime identity
- **WHEN** code needs to decide whether to offer a TLS-only feature
- **THEN** it queries `getRuntimeCapabilities().secureServing`, and the existing lint rule (`no-runtime-identity-capability`) rejects any `runtime === 'node'`-style substitute for this decision

### Requirement: Request-target preservation is a negotiated capability

`RuntimeCapabilities` SHALL include a `rawRequestTarget: boolean` flag produced by
`capabilitiesFor()`/`probeCapabilities()` like every other capability flag, reporting whether the
runtime is verified to hand the application the request target unnormalized. The flag SHALL be `true`
only where that is empirically confirmed. It informs documentation and the conformance expectation
for target-dependent guarantees such as dot-segment rejection; it MUST NOT be used to branch on
runtime identity.

#### Scenario: Runtimes that preserve the target report true

- **WHEN** `capabilitiesFor('node')` is queried
- **THEN** it reports `rawRequestTarget: true`, matching the raw request target the Node adapter
  receives

#### Scenario: A normalizing runtime reports false rather than assuming parity

- **WHEN** a runtime normalizes the request target before the application observes it
- **THEN** `capabilitiesFor()` reports `rawRequestTarget: false` for it, rather than inheriting the
  answer of another runtime

#### Scenario: The producing mapping is exempt, decisions are not

- **WHEN** the lint rule scans for runtime-identity capability branching
- **THEN** the `capabilitiesFor()` mapping that produces this flag is not flagged, while any
  behaviour that branches on a runtime name to decide target handling fails the rule

#### Scenario: Conformance derives its expectation from the capability

- **WHEN** the conformance suite asserts dot-segment handling for an adapter
- **THEN** it reads `rawRequestTarget` and asserts the documented outcome for that value, and a
  divergence between the reported capability and the observed behaviour fails the suite

#### Scenario: Named capability profiles expose the flag

- **WHEN** a `CapabilityProfile` is read for documentation or defaults
- **THEN** it includes `rawRequestTarget`, derived from `capabilitiesFor()` and not hand-maintained
  separately

### Requirement: Telemetry and profiling capabilities are negotiated via RuntimeCapabilities
`@nextrush/types` and `@nextrush/runtime` SHALL expose additive `RuntimeCapabilities` flags (`diagnosticsChannel`, `eventLoopDelay`, `v8Profiler`, `jscProfiler`, `denoMemory`, `nativeOtelEnv`, `highResMonotonicClock`) populated in `capabilitiesFor()` and `probeCapabilities()`, and profiler drivers SHALL select behavior strictly from these flags without runtime-identity branching.

#### Scenario: Profiler driver selection via capability flags
- **GIVEN** a runtime environment probed via `probeCapabilities()`
- **WHEN** `@nextrush/profiler` selects a profiling driver
- **THEN** selection SHALL inspect only `RuntimeCapabilities` booleans (passing `nextrush/no-runtime-identity-capability` with zero violations) and report `clockClamped: true` when `highResMonotonicClock` is `false`

### Requirement: Unreferenced `workers` and `sharedArrayBuffer` capability booleans are removed without speculative replacements
`RuntimeCapabilities` SHALL NOT expose `workers` or `sharedArrayBuffer`, and `capabilitiesFor()` / `probeCapabilities()` MUST return only the 16 live capability flags with zero speculative worker capability booleans until a shipping consumer exists under `ADR-0043`.

#### Scenario: Known runtimes and unknown probing omit `workers` and `sharedArrayBuffer` while preserving all 16 live flags
- **GIVEN** a caller invokes `capabilitiesFor(runtime)` across `'node'`, `'bun'`, `'deno'`, `'deno-deploy'`, `'cloudflare-workers'`, `'vercel-edge'`, `'edge'`, and `'unknown'` (probing globals with `Worker` and `SharedArrayBuffer` defined on `globalThis`)
- **WHEN** the returned `RuntimeCapabilities` keys and flag values are inspected
- **THEN** `'workers' in caps` and `'sharedArrayBuffer' in caps` are both `false` for every runtime (including `'unknown'` even when `globalThis.Worker` and `globalThis.SharedArrayBuffer` exist), and all 16 remaining flags retain their exact pre-change matrix values
