# Page archetypes

Pick one archetype per page. Do not merge a tutorial into a reference table or bury quick-start steps under deep internals. Target `140-260` lines for every archetype (reference pages may run shorter when tables are complete).

## 1. Concept / visual explainer

**Goal:** build one mental model and teach why the mechanism exists before showing configuration.

1. Frontmatter: `title`, `description`, `keywords`.
2. Problem and why (2 short paragraphs): what breaks without this mechanism.
3. Live visual: dedicated interactive visualizer (for example `<SegmentTrieVisualizer />`).
4. How it works: exact execution order, constraints, edge cases, and failure behavior verified against source.
5. Diagram: `<DiagramFrame mode="mermaid" track="fn|cls|shared" axFallback={...} />` modeling the real control or data flow.
6. Runnable example: complete TypeScript snippet for one track, Bun first.
7. Contract table and anti-pattern: `<ApiTable>` with verified options/fields, plus `<PatternCompare>`.
8. Honest trade-offs and `<Cards>` linking to existing pages.

## 2. Getting started / guide

**Goal:** take a reader from zero to a working, verified task.

1. Frontmatter: `title`, `description`, `keywords`.
2. Outcome and prerequisites (runtime priority: Bun, Node >= 24, Edge, Lambda, Deno).
3. Install or scaffold: `<InstallPill />` or `<PipelineStepper variant="setup" />`.
4. Minimal working code: runnable file(s) with zero hidden boilerplate and clear track imports (`nextrush` or `nextrush/class`).
5. Verification command: exact curl or `nextrush request` command with expected output.
6. Common mistakes: concise `<PatternCompare>` or short troubleshooting list covering real errors.
7. Next steps: 2-4 `<Cards>` links to related guides or concepts.

## 3. Reference

**Goal:** fast, exact lookup with zero teaching filler.

1. Frontmatter: `title`, `description`, `keywords`.
2. One-line summary plus import path and runtime support note.
3. Complete `<ApiTable>` rows: exact member names, TypeScript types, defaults, required/deprecated flags, and concise behavior.
4. Signature or payload snippet: verified directly from `packages/*/src/` types and schemas.
5. Error codes and edge behaviors (exact `.code` strings and HTTP statuses).
6. Related concept or guide links.

## 4. Architecture

**Goal:** explain internal boundaries, ownership, and invariants for contributors and advanced users.

1. Frontmatter: `title`, `description`, `keywords`.
2. Design constraints and non-goals (for example L1 portable core vs L2 runtime adapters, hot-path zero-allocation rules).
3. Topology or lifecycle diagram: `<DiagramFrame mode="mermaid" track="shared" axFallback={...} />` with accurate Mermaid type.
4. Module ownership and request path: cite real packages and entrypoints.
5. Failure, concurrency, and security invariants (cancellation, bounds, redaction, symlink/injection guards).
6. Trade-offs accepted and links to package `ARCHITECTURE.md`, ADRs, or RFCs.
