# Delta for node-adapter

## ADDED Requirements

### Requirement: Native HTTP `QUERY` dispatch and body parity on `@nextrush/adapter-node`

`@nextrush/adapter-node` SHALL accept incoming HTTP `QUERY` requests, stream and buffer request bodies via `NodeBodySource` with the same size limits as `POST`, and preserve RFC 10008 response headers (`Accept-Query`, `Content-Location`, `ETag`) and statuses (`200`, `303`, `304`, `405`, `415`).

#### Scenario: `QUERY` request with JSON body and `Content-Location` succeeds on Node
- **WHEN** a real Node HTTP `QUERY` request with a JSON body is dispatched to `app.query('/search', ...)`
- **THEN** `ctx.method === 'QUERY'`, the parsed body is readable, and response headers such as `Content-Location` and `Accept-Query` are preserved
