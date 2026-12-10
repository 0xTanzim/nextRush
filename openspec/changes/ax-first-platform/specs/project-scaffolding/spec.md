# project-scaffolding Specification Delta

## ADDED Requirements

### Requirement: Side-effect-free src/app.ts separation and CLI-optional AGENTS.md
`create-nextrush` SHALL generate a side-effect-free `src/app.ts` exporting the constructed application separately from `src/index.ts` (which handles environment loading and `serve(app)`), and SHALL emit a concise (<45-line), CLI-optional `AGENTS.md` in every template pointing agents to `app.request()`, `nextrush/ax`, installed package manifests, and optional `nextrush` CLI commands.

#### Scenario: Importing generated src/app.ts performs zero network or port side effects
- **GIVEN** a newly scaffolded functional, class-based, or full NextRush project on Node, Bun, or Deno
- **WHEN** a test or agent imports `src/app.ts` directly without starting `src/index.ts`
- **THEN** `app.request('/health')` SHALL execute in-memory with zero bound ports, and `AGENTS.md` SHALL exist at the project root with valid instructions for both CLI and non-CLI workflows
