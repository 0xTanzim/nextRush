## ADDED Requirements

### Requirement: `@nextrush/runtime` splits into strict `./core`, `./server`, and `./web` subpaths with zero cross-runtime leakage
`@nextrush/runtime` SHALL expose `./core` (scheduler, `settleDispatch`, `ResponseState`, `BodyTransport`, `BootGate`, `RequestTarget`, `Query`), `./server` (`LoadShedder`, `GracefulShutdown`, `ServerError`), and `./web` (`SlimWebContext`, `WebBodyTransport`, `toFetchHandler`) without a catch-all root barrel that drags `/web` into Node or `/server` into Edge.

#### Scenario: Node adapter bundle contains zero bytes of `@nextrush/runtime/web` and Edge adapter bundle contains zero bytes of `@nextrush/runtime/server`
- **GIVEN** a minimal Node server app (`@nextrush/adapter-node`) and a minimal Edge fetch app (`@nextrush/adapter-edge`)
- **WHEN** both are bundled with `esbuild --bundle --minify --tree-shaking --metafile`
- **THEN** the Node bundle imports zero modules from `@nextrush/runtime/web` and `@nextrush/stream`, and the Edge bundle imports zero modules from `@nextrush/runtime/server` and `@nextrush/stream`

### Requirement: Unified `ResponseState`, `settleDispatch`, and `BodyTransport` replace duplicated runtime engines
`@nextrush/runtime/core` SHALL provide one `ResponseState`, one `settleDispatch(ctx, dispatch, sink, hooks?)`, and one `BodyTransport` contract shared across Node, Bun, Deno, Edge, and Serverless adapters, eliminating duplicated header-record, timeout-settlement, and body-buffering implementations.

#### Scenario: Timeout, abort, double-response, and concurrent body-limit invariants behave identically across Node, Bun, and Deno via shared engines
- **GIVEN** identical routes testing `50ms` timeout (`504`), mid-flight abort, post-commit response immutability, and concurrent `Promise.all([buffer(1_048_576), buffer(1024)])`
- **WHEN** executed against real Node, Bun, and Deno servers
- **THEN** all three runtimes enforce identical status codes, error codes, single-flush guarantees, and bounded memory cleanup through the shared `settleDispatch`, `ResponseState`, and `BodyTransport` engines
