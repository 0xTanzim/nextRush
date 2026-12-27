---
name: engineering-documentation
description: Write, rewrite, and review NextRush MDX documentation using Design System v7.0 visuals, source-verified APIs, track isolation, and strict prose gates.
---

# NextRush documentation skill

Write docs that explain the problem, show live mechanics, and give runnable code backed by real source files. Keep every page tight, scannable, and honest about trade-offs.

Load companion references when authoring or auditing pages:

- [references/v7-components.md](references/v7-components.md): source-verified Design System v7.0 MDX primitives, prop tables, `axFallback` rules, and deprecated legacy tags.
- [references/page-archetypes.md](references/page-archetypes.md): four page structures (Concept, Getting Started / Guide, Reference, Architecture) aligned to `context.mdx`, `routing.mdx`, `errors.mdx`, and `middleware.mdx`.
- [references/subagent-brief.md](references/subagent-brief.md): mandatory copy-paste brief template for any docs subagent.

## Four-part cognitive-load contract

Every teaching page follows this exact four-part progression:

1. **Orient:** compact `<DocHero>` with 2 short paragraphs plus 3 to 4 `<DocHeroPill>`s. Add zero duplicate read-time badges, because the header `ReadingProgress` component owns read time. Follow with `<CheckListCard tone="ok">` listing what the reader learns.
2. **Visualize:** one live v7.0 visualizer (such as `<SegmentTrieVisualizer />` or `<MiddlewareOnionVisualizer />`) or a strict OKLCH `<DiagramFrame mode="mermaid" axFallback={...} />`. Pair with `<StepFlow>` when summarizing discrete stages.
3. **Prove and run:** Bun-first runnable TypeScript code inside `<TrackCodeTabs>` / `<TrackPanel>`, an obsidian `<TerminalRun>` with copyable command and expandable sample output, and `<PatternCompare>` for avoid-vs-use proof.
4. **Verify and lock:** close with `<CheckListCard>`, `<TradeoffGrid>`, `<DecisionCards>`, `<MistakeList>`, and `<ApiTable>` as appropriate, plus `<Cards>` linking to real existing pages.

Target `140-260` lines per MDX page. Cut padding, never substance. Split a page when it combines two jobs (for example, deep internals inside a quick-start guide), and cross-link instead of duplicating facts.

## Design System v7.0 surface rules

All custom components and MDX additions must use Design System v7.0 tokens and surfaces:

- Use strict `var(--ds-*)` OKLCH tokens everywhere, including Mermaid theme configs.
- Zero raw hex codes and zero `bg-white` or `text-white` utility classes.
- Code blocks use crisp `--ds-card` editor panes, separated `border-r` line-number gutters, and `TS` / `HTTP` / `JSON` micro-badges.
- CLI commands and sample outputs use obsidian `--ds-term-*` `<TerminalRun>` shells.
- Use `divide-y` lists instead of nested box-in-box cards.
- Keep interactive marks aligned with `-mx-1`.
- Never use deprecated legacy tags listed in [references/v7-components.md](references/v7-components.md).

## Information architecture (4-tab IA)

Place every page inside the four-tab IA:

- **Docs:** `Fundamentals`, `Capabilities`, `Examples`, `Build & Ship`
- **Reference:** API tables, package contracts, and `Error Explorer` (`<ErrorExplorer />`)
- **Architecture:** internal boundaries, runtime adapters, L1/L2 separation, and invariants
- **Support:** troubleshooting, migration, compatibility, and FAQs

Verify internal links resolve to real files under `apps/website/content/docs/`.

## Prose voice (`unslop-pstack` + `humanX` + `humanizer-zh`)

Write like a senior systems engineer explaining code at a whiteboard. Combine three rule sets:

### `unslop-pstack` (rules 3, 7-19, 23-33)

- **Rule 3:** No trailing `-ing` phrases that add no fact (`highlighting...`, `ensuring...`).
- **Rule 7:** No AI vocabulary: `additionally`, `crucial`, `delve`, `enhance`, `foster`, `landscape`, `pivotal`, `showcase`, `testament`, `underscore`, `vibrant`, `leverage`, `robust`, `seamless`.
- **Rule 8:** Say `is` or `has`, not `serves as`, `stands as`, `boasts`, or `features`.
- **Rule 9:** No `not just X, but Y` contrast clichés. State the point directly.
- **Rule 10:** Do not force ideas into threes.
- **Rule 11:** One name per thing. Repeat it instead of cycling synonyms.
- **Rule 12:** No `from X to Y` unless X and Y sit on a real scale.
- **Rule 13:** No em dashes, en dashes, or hyphens used as dashes. Use a period or a comma.
- **Rule 14:** Put a colon before a list or example, never mid-sentence as a connector.
- **Rule 15:** Do not bold every proper noun or acronym.
- **Rule 16:** No redundant bold label and colon restating its line.
- **Rule 17:** Sentence-case headings that state intent (avoid generic `Overview`, `Details`, or `Notes`).
- **Rule 18:** No decorative emojis.
- **Rule 19:** Straight quotes (`'`, `"`) and ASCII punctuation.
- **Rule 23:** Cut filler (`in order to` becomes `to`; delete `it is important to note that`).
- **Rule 24:** One hedge at most: `may`.
- **Rule 25:** No generic conclusions. State concrete facts or next steps.
- **Rule 26:** No abstract metaphor nouns: `substrate`, `wedge`, `vector`, `nexus`, `primitive`, `harness`, `surface`, `scaffolding`, `paradigm`, `ratchet`, `north star`, `flywheel`. Use the concrete word.
- **Rule 27:** Name the mechanism or number. Cut sentences that could appear unchanged in another project's docs.
- **Rule 28:** One idea per sentence. Split sentences a reader has to reread.
- **Rule 29:** Active voice. Name the actor unless it is unknown or irrelevant.
- **Rule 30:** Cut adverbs or use a stronger verb. Give the number.
- **Rule 31:** Plain words: `use`, not `utilize` or `leverage`.
- **Rule 32:** No metaphor, aphorism, personified code, or figurative verbs where a literal phrase exists.
- **Rule 33:** Write whole sentences with articles and verbs. Spell out arrows and abbreviations in prose.

### `humanX`

- **Burstiness:** vary sentence length. Pair a short, blunt sentence with a longer multi-clause explanation.
- **Concrete grounding:** include at least one concrete detail per paragraph (a status code, header name, default limit, file path, or CLI command).
- **Strong stances:** state real trade-offs directly instead of hiding behind neutral hedging.
- **Hard preservation boundary:** never alter code fences, inline code, URLs, CLI flags, symbols, error codes, or measured metrics when rewriting prose.

### `humanizer-zh` (Chinese and multilingual docs)

- Write natural target-language rhythm without English-to-Chinese translationese or dropped particles.
- Keep technical terms, code identifiers, error codes, URLs, and CLI flags verbatim.
- Preserve core technical meaning and structure across translations.

Also enforce `apps/website/scripts/verify/lint-check.ts` (`FORBIDDEN_WORDS`).

## Runtime priority and track isolation

**Runtime order:** list examples and support notes in this exact order unless a feature is runtime-specific:

```text
Bun -> Node >= 24 -> Edge -> Lambda -> Deno
```

Default runnable snippets, `<InstallPill>`, and `<TerminalRun>` usage to Bun first. State runtime gaps explicitly (for example, disk uploads require Bun or Node, not Edge).

**Track isolation:** keep Functional and Class-Based APIs separated with `<TrackCodeTabs>` / `<TrackPanel>` or dedicated pages:

| Track | Badge / prop | Import entrypoint | Never mix in |
|---|---|---|---|
| Functional | `track="fn"` (`ƒ Functional`) | `nextrush` | Decorators, `@Controller`, `nextrush/class` |
| Class-Based | `track="cls"` (`@ Class-Based`) | `nextrush/class` | Unexplained functional-only routing patterns |
| Shared core | `track="shared"` | Either track | Deprecated `@nextrush/decorators` or `@nextrush/controllers` |

## Source-verified NextRush API rules

Never copy signatures or decorators from old docs or memory. Verify against `packages/*/src/` before writing a line. Enforce these non-negotiable API facts:

- `ctx.json()` returns `void`. Never write `return ctx.json(...)`.
- Class decorators are singular: `@UseGuard`, `@UseInterceptor`, `@UseFilter`, `@UseMiddleware`.
- Parameter decorators (`@Param`, `@Query`, `@Body`, `@Header`, `@Ctx`) require `experimentalDecorators: true`. Otherwise use `defineController()`.
- Real DI lifecycle hooks are `onInit`, `onShutdown`, and `onRequestEnd`. Never write `onDispose`.
- SSE writes use `SSEStreamWriter.write({ id, event, data })`. Never write `stream.send()`.
- Runtime priority is `Bun -> Node >= 24 -> Edge -> Lambda -> Deno`.

## Inline declarative props

Keep interactive visualizer and diagram props explicit and inline inside MDX files. Never hide `title`, `rows`, `chart`, `axFallback`, `avoid`, or `use` behind imported constants or helper wrappers.

Why:

- `extractDiagramFallbacks()` in `apps/website/src/lib/source.ts` parses `<DiagramFrame>` with a static regex. It captures only inline `axFallback="..."` or ``axFallback={`...`}`` literals (and inline `title="..."`) for `/llms-*.txt`.
- Passing a variable to `axFallback` silently drops the diagram summary from LLM artifacts.
- Inline props keep diffs reviewable and pages self-contained.

## Source verification before writing

1. Check exported symbols and types in `packages/*/src/`.
2. Confirm runtime constraints, defaults, and error `.code` values in implementation and tests.
3. Verify MDX component names and props in `apps/website/src/mdx-components.tsx` and `apps/website/src/components/visuals/`.
4. Verify internal links resolve to real files under `apps/website/content/docs/`.
5. Mark unmeasured runtime behavior as unverified instead of guessing.
6. For Mermaid inside `<DiagramFrame mode="mermaid" chart={`...`} />`, pick the matching diagram type (`sequenceDiagram`, `stateDiagram-v2`, `flowchart`, `classDiagram`, `erDiagram`), use OKLCH token styles (no raw hex), escape JSX-sensitive characters, and always include an inline `axFallback`.

## Verification gates

Run these checks (from `apps/website` for `bun run` scripts, or repo root for `pnpm artifacts:ax:check`) before reporting any doc change as done:

```bash
bun run lint
bun run typecheck
bun run docs:verify
bun run docs:verify-registry
bun run build
pnpm artifacts:ax:check
```

What each gate proves:

- `bun run lint`: runs `oxlint` over website source and scripts.
- `bun run typecheck`: runs `next typegen && bun check --no-script` over website components and scripts.
- `bun run docs:verify`: runs `bun scripts/verify/index.ts` (internal links, code compilation, `FORBIDDEN_WORDS`, heading intent, deprecated imports, reference checks, translation freshness, design tokens).
- `bun run docs:verify-registry`: runs `bun scripts/verify-registry-parity.ts` to verify registered MDX components match the catalog.
- `bun run build`: runs `next build && bun ../../scripts/docs/postbuild.ts`.
- `pnpm artifacts:ax:check`: verifies generated AX manifests, error docs, `llms.txt`, and `AGENTS.md` stay in sync.
- **Live browser QA:** open the rendered page locally in both Light and Dark themes to inspect interactive visualizers, Mermaid rendering, contrast, keyboard focus, and mobile width. Source inspection alone does not verify rendered output.
