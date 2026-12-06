# Delta for web-adapters

## ADDED Requirements

### Requirement: Native HTTP `QUERY` parity on Web adapters and honest Next.js platform boundary

`@nextrush/adapter-bun`, `@nextrush/adapter-deno`, and `@nextrush/adapter-edge` (`workerd`) SHALL dispatch incoming HTTP `QUERY` requests with request bodies and empty bodies identically to `@nextrush/adapter-node`. `@nextrush/adapter-nextjs` SHALL NOT export a `QUERY` named handler because Next.js App Router rejects unknown route handler exports.

#### Scenario: `QUERY` with body and empty body passes cross-adapter conformance
- **WHEN** the conformance suite runs `QUERY` requests against Node, Bun, Deno, and Edge/`workerd` drivers
- **THEN** all four drivers dispatch static and parametric `QUERY` routes with JSON bodies, empty bodies, `303`/`304`, and `OPTIONS`/`405` `Accept-Query` headers identically
