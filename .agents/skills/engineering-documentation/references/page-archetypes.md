# Page archetypes

Pick one archetype per page. Do not merge a tutorial into a reference table or bury quick-start steps under deep internals. Target `140-260` lines per page (reference tables may run shorter when complete).

Every archetype aligns with the gold-standard v7.0 layout established in `context.mdx`, `routing.mdx`, `errors.mdx`, and `middleware.mdx`, following the 4-part cognitive-load contract: **Orient -> Visualize -> Prove and run -> Verify and lock**.

## 1. Concept / visual explainer

**Gold standard:** `context.mdx`, `routing.mdx`, `errors.mdx`, `middleware.mdx`.

**Goal:** build one mental model and teach why the mechanism exists before showing configuration.

1. **Frontmatter:** `title`, `description`, `keywords`.
2. **Orient (`<DocHero>` + `<CheckListCard>`):**
   - `<DocHero eyebrow="...">` with 2 short paragraphs stating the problem and NextRush's solution, plus 3 to 4 `<DocHeroPill>`s. Add zero read-time badges (header `ReadingProgress` owns read time).
   - `## What you'll learn` with `<CheckListCard tone="ok">` and 4 `<CheckItem>` rows.
3. **Visualize:**
   - Optional compact core-idea flow strip using `--ds-*` OKLCH tokens.
   - One interactive zero-prop v7.0 visualizer (for example `<ContextAnatomyVisualizer />`, `<ErrorShieldVisualizer />`, `<SegmentTrieVisualizer />`, or `<MiddlewareOnionVisualizer />`).
   - `<StepFlow>` breaking down the stages (2 to 4 columns).
   - `<DiagramFrame mode="mermaid" track="fn|cls|shared" axFallback={...} />` modeling the real control or data flow.
4. **Prove and run:**
   - Complete Bun-first TypeScript example inside `<TrackCodeTabs>` / `<TrackPanel track="fn">` and `<TrackPanel track="cls">` (when both tracks apply).
   - Obsidian `<TerminalRun>` with a copyable command and expandable sample response/log output.
   - `<PatternCompare>` contrasting a real mistake against the recommended pattern with explicit consequences.
5. **Verify and lock:**
   - `<ApiTable>` with source-verified options, defaults, and behaviors.
   - `<TradeoffGrid>` (`benefits`, `costs`, `alternatives`, `chosen`) and/or `<DecisionCards>` (`use`, `avoid`, `alt`).
   - `<MistakeList>` / `<Mistake>` for real failure diagnoses.
   - `<Cards>` linking to existing pages.

## 2. Getting started / guide

**Goal:** take a reader from zero to a working, verified task.

1. **Frontmatter:** `title`, `description`, `keywords`.
2. **Orient:** `<DocHero>` with 2 short paragraphs + 3 to 4 `<DocHeroPill>`s naming runtime priority (`Bun -> Node >= 24 -> Edge -> Lambda -> Deno`), plus `<CheckListCard tone="ok">` listing what the reader ships.
3. **Visualize:** `<PipelineStepper variant="setup" />` or `<StepFlow>` showing the setup sequence.
4. **Prove and run:**
   - `<InstallPill />` (Bun first; optional `defaultMode="create"`).
   - Minimal runnable file(s) with zero hidden boilerplate and isolated track imports (`nextrush` or `nextrush/class`).
   - `<TerminalRun>` with the exact `curl` or `nextrush request` command and expandable expected output.
5. **Verify and lock:**
   - `<MistakeList>` or `<PatternCompare>` covering real setup errors.
   - `<CheckListCard tone="ok">` pre-flight verification list and 2 to 4 `<Cards>` links to next guides or concepts.

## 3. Reference

**Goal:** fast, exact lookup with zero teaching filler.

1. **Frontmatter:** `title`, `description`, `keywords`.
2. **Orient:** compact `<DocHero>` or one-line summary with import path and runtime support note (`Bun -> Node >= 24 -> Edge -> Lambda -> Deno`).
3. **Visualize (optional):** `<ErrorExplorer />` on the error reference page, or a compact `<DiagramFrame mode="mermaid" axFallback={...} />` for payload or state lifecycles.
4. **Prove and run:** verified TypeScript signature or payload snippet directly from `packages/*/src/` types and schemas.
5. **Verify and lock:**
   - Complete `<ApiTable>` rows: exact member names, TypeScript types, defaults, required/deprecated flags, and concise behavior.
   - Exact error `.code` strings and HTTP statuses.
   - Related concept or guide links.

## 4. Architecture

**Goal:** explain internal boundaries, ownership, and invariants for contributors and advanced users.

1. **Frontmatter:** `title`, `description`, `keywords`.
2. **Orient:** `<DocHero>` stating design constraints and non-goals (for example, L1 portable core vs L2 runtime adapters and hot-path zero-allocation rules) plus 3 to 4 `<DocHeroPill>`s.
3. **Visualize:** `<DiagramFrame mode="mermaid" track="shared" axFallback={...} />` with the matching Mermaid diagram type and strict OKLCH tokens.
4. **Prove and run:** module ownership and request path citing real packages, entrypoints, and `<RuntimeDiffStrip />` or `<AnatomyCanvas>` where helpful.
5. **Verify and lock:**
   - Failure, concurrency, and security invariants (cancellation, bounds, redaction, symlink/injection guards) in `<ConceptCards>` or `<CheckListCard>`.
   - `<TradeoffGrid>` documenting accepted trade-offs.
   - Links to package `ARCHITECTURE.md`, ADRs, or RFCs.
