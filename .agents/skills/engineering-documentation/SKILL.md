---
name: engineering-documentation
description: Write, rewrite, and review NextRush MDX documentation using Design System v7.0 visuals, source-verified APIs, track isolation, and strict prose gates.
---

# NextRush documentation skill

Write docs that explain the problem, show live mechanics, and give runnable code backed by real source files. Keep every page tight, scannable, and honest about trade-offs.

Load companion references only when needed:

- [references/v7-components.md](references/v7-components.md): verified Design System v7.0 MDX primitives, props, and `axFallback` rules.
- [references/page-archetypes.md](references/page-archetypes.md): four page structures (Concept, Guide, Reference, Architecture).

## Density target (140-260 lines)

Target `140-260` lines per MDX page. Cut padding, never substance. Every teaching page balances four elements:

1. **Live visual:** one interactive v7.0 visualizer or `<DiagramFrame>` that exposes the core mechanism.
2. **Humanized theory:** why the design exists, exact execution rules, edge cases, and failure modes.
3. **Runnable code:** complete, copy-paste-runnable TypeScript matching the page's track and runtime order.
4. **Contract and trade-offs:** `<ApiTable>` or `<PatternCompare>` for exact surfaces, plus limits and next-step links.

Split a page when it crosses ~260 lines or combines two jobs (for example, deep internals inside a quick-start guide). Cross-link instead of duplicating facts.

## Prose voice (`unslop-pstack` + `humanX`)

Write like a senior systems engineer explaining code at a whiteboard:

- Vary sentence length and keep prose paragraphs to 2-3 short lines in plain English (Next.js docs clarity).
- Convert plain bullet walls, rules, and trade-off lists into colored visual blocks (`<ConceptCards>`, `<StepFlow>`, or `<DecisionCards>`).
- Use plain verbs and concrete mechanisms (`splits on /`, `returns HTTP 400`, `calls onRequestEnd()`).
- Prefer active voice and sentence-case headings that state intent (avoid generic headings such as `Overview`, `Details`, or `Notes`).
- Use straight quotes (`'`, `"`) and ASCII punctuation. Never use em dashes or en dashes; use colons, commas, semicolons, or parentheses.
- Never use promotional filler, forced metaphors, or `not X, but Y` contrast clichés. Enforce the word list in `apps/website/scripts/verify/lint-check.ts` (`FORBIDDEN_WORDS`).
- Preserve code blocks, URLs, CLI flags, symbols, error codes, and numeric facts verbatim when editing prose.

## Runtime priority and track isolation

**Runtime order:** list examples and support notes in this order unless a feature is runtime-specific:

```text
Bun -> Node >= 24 -> Edge -> Lambda -> Deno
```

Default runnable snippets and `<InstallPill>` usage to Bun first. Note runtime gaps explicitly (for example, disk uploads require Bun or Node, not Edge).

**Track isolation:** keep Functional and Class-Based APIs strictly separated on every page:

| Track | Badge / prop | Import entrypoint | Never mix in |
|---|---|---|---|
| Functional | `track="fn"` (`ƒ Functional`) | `nextrush` | Decorators, `@Controller`, `nextrush/class` |
| Class-Based | `track="cls"` (`@ Class-Based`) | `nextrush/class` | Unexplained functional-only routing patterns |
| Shared core | `track="shared"` | Either track | Never import deprecated `@nextrush/decorators` or `@nextrush/controllers` |

## Inline declarative props (inspired by `remotion-interactivity`)

Keep interactive visualizer and diagram props explicit and inline inside MDX files. Never hide `title`, `rows`, `chart`, `axFallback`, `avoid`, or `use` behind imported constants or indirect helper wrappers when authoring `.mdx`.

Why this matters technically:

- `extractDiagramFallbacks()` in `apps/website/src/lib/source.ts` parses `<DiagramFrame>` with a static regex. It only captures inline `axFallback="..."` or ``axFallback={`...`}`` literals (and inline `title="..."`) for `/llms-*.txt`.
- Passing a variable to `axFallback` silently drops the diagram summary from LLM outputs.
- Inline props make code diffs reviewable and keep docs self-contained in one file.

## Source verification before writing

Never copy signatures, defaults, or option names from old docs or memory. Verify every claim against live source code before publishing a line:

1. Check exported symbols and types in `packages/*/src/`.
2. Confirm runtime constraints, defaults, and error `.code` values in implementation and tests.
3. Verify MDX component names and props in `apps/website/src/mdx-components.tsx` and `apps/website/src/components/visuals/`.
4. Verify internal doc links resolve to real files under `apps/website/content/docs/`.
5. Mark unmeasured runtime behavior as unverified instead of guessing.

When writing Mermaid inside `<DiagramFrame mode="mermaid" chart={`...`} />`:

- Pick the diagram type that models the subject (`sequenceDiagram` for request round-trips, `stateDiagram-v2` for lifecycles, `flowchart` for decision trees, `classDiagram` or `erDiagram` for types and data).
- Escape JSX-sensitive characters and verify valid Mermaid syntax.
- Always include an inline `axFallback` summarizing the nodes, edges, and decision rules in plain text.

## Verification gates

Run all applicable checks before reporting a doc change as done:

```bash
pnpm --filter website typecheck
pnpm --filter website docs:verify
pnpm --filter website build
pnpm artifacts:ax:check
```

What each gate proves:

- `typecheck`: runs `next typegen && bun check --no-script` over website components and scripts.
- `docs:verify`: checks internal links, sampled code compilation, lint rules (`FORBIDDEN_WORDS`, heading intent, deprecated imports), static reference matches, translation freshness, design tokens, and orange-spec CSS values.
- `build`: builds Next.js output and runs `scripts/docs/postbuild.ts`.
- `artifacts:ax:check`: runs `bun scripts/generate-ax-artifacts.ts --check` so generated manifests, error docs, `llms.txt`, and `AGENTS.md` stay in sync.
- **Live browser:** open the rendered page locally after `dev` or `build` to inspect interactive visualizers, Mermaid rendering, light/dark contrast, keyboard focus, and mobile width. Source inspection alone does not verify visual output.
