## ADDED Requirements

### Requirement: `@nextrush/adapter-node` depends strictly on `/runtime/core` + `/runtime/server` and supports `directStaticPost` + `NodeBodyTransport`
`@nextrush/adapter-node` SHALL NOT import `@nextrush/runtime/web` or `@nextrush/stream`, SHALL use `NodeBodyTransport` and shared `settleDispatch`, and SHALL support `directStaticPost` alongside `directStaticGet` while preserving HTTP/2 `NGHTTP2_CANCEL` and Rapid Reset defenses.

#### Scenario: Node server handles static `GET`/`POST`, timeouts, and HTTP/2 cancellation with zero `/runtime/web` bytes bundled
- **GIVEN** a Node server built with `@nextrush/adapter-node` serving `GET /ping`, `POST /items`, and a stalling route with `50ms` timeout
- **WHEN** bundled with `esbuild` and exercised over live HTTP/1.1 and HTTP/2 on Node `v26.15.1`
- **THEN** the bundle contains `0 B` of `@nextrush/runtime/web` and `@nextrush/stream`, `GET /ping` and `POST /items` execute on the direct static fast paths, and stalled/cancelled requests settle cleanly with `504` / `NGHTTP2_CANCEL`
