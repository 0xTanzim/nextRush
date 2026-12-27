# Design System v7.0 MDX primitives

Every component below is registered in `apps/website/src/mdx-components.tsx` (and visual primitives are exported from `apps/website/src/components/visuals/index.ts`). Re-check source props before using a component in a new pattern.

## Orientation and hero primitives

| Component | Exact props (source-verified) | Use for |
|---|---|---|
| `<DocHero>` | `eyebrow?: string`, `children: ReactNode` | Compact page intro with 2 short paragraphs and 3 to 4 `<DocHeroPill>`s. Do not add read-time badges; header `ReadingProgress` owns read time. |
| `<DocHeroPill>` | `children: ReactNode` | Short scannable capability or guarantee pill rendered inside `<DocHero>`. |

## Parameterized visual and proof primitives

Keep all props inline in MDX so diffs stay readable and static extractors capture text fallbacks.

| Component | Exact props (source-verified) | Use for |
|---|---|---|
| `<DiagramFrame>` | `title`, `mode` (`'mermaid' \| 'schematic'`), `chart?`, `children?`, `caption?`, `track?` (`'fn' \| 'cls' \| 'shared'`), `legend?` (`{ label, tone }[]`), `axFallback?` | Mermaid charts or custom schematics with zoom, source toggle, copy, and plain-text fallback. |
| `<ApiTable>` | `title?`, `rows` (`{ name, type, defaultValue?, required?, deprecated?, behavior, anchor? }[]`), `caption?`, `track?` | Exact API options, envelope fields, or defaults. Auto-shows search filter at `rows.length >= 8`. |
| `<PatternCompare>` | `title`, `track?`, `avoid` (`{ label, filename?, code, consequence }`), `use` (`{ label, filename?, code, consequence }`), `copyAvoid?` | Side-by-side anti-pattern vs recommended pattern with explicit consequences. |
| `<TrackCodeTabs>` | `title?`, `defaultTrack?: 'fn' \| 'cls'` (default `'fn'`), `className?`, `children: ReactNode` | Synced Functional vs Class-Based code tabs persisted in `localStorage` (`nextrush-docs-track`). Supports Arrow/Home/End keys. |
| `<TrackPanel>` | `track: 'fn' \| 'cls'`, `children: ReactNode` | Panel rendered inside `<TrackCodeTabs>`. |
| `<TerminalRun>` | `command: string`, `note?: string`, `defaultOpen?: boolean` (default `false`), `outputs?: readonly TerminalSampleOutput[]` | Obsidian `--ds-term-*` CLI command box with copy button and expandable sample logs/JSON. Each output item: `{ label: string, status?: string, statusTone?: 'ok' \| 'warn' \| 'err' \| 'info', request?: string, log?: string, json?: string }`. |
| `<AnatomyCanvas>` | `title`, `filename`, `lines` (`string[]`), `callouts` (`{ id, pin, line, title, detail, badge? }[]`), `track?` | Line-pinned interactive code walkthrough with keyboard navigation. |
| `<PipelineStepper>` | `steps` (`{ id, label, sub?, state, detail?, command?, verifyLabel?, meta? }[]`), `variant?` (`'pipeline' \| 'setup'`), `detour?`, `selectedIndex?`, `onSelectStep?`, `label?` | Linear step rails with optional error/bypass detour arc. `state`: `'pending' \| 'active' \| 'done' \| 'bypassed' \| 'error'`. |
| `<LookupTraceCompare>` | `trieLookups`, `flatChecks`, `rows` (`{ line, pattern, handler, status }[]`), `onSelectLine?` | Trie lookup hops vs linear scan checks. `status`: `'matched' \| 'checked' \| 'rejected' \| 'skipped'`. |
| `<InstallPill>` | `pkg?` (default `'nextrush'`), `defaultMode?` (`'add' \| 'create'`) | Package-manager switcher ordered `bun`, `pnpm`, `npm`, `yarn`. |
| `<ProjectExplorer>` | `initialTrack?` (`'fn' \| 'cls'`, default `'fn'`) | Interactive file-tree and snippet explorer comparing project layouts. |
| `<CheckListCard>` | `tone?: VisualBlockTone` (default `'ok'`), `pill?: string`, `cols?: 1 \| 2` (default `1`), `children: ReactNode` | Summary, learning-goal, or pre-flight checklist card. |
| `<CheckItem>` | `tone?: VisualBlockTone` (default `'ok'`), `icon?: 'check' \| 'alert'` (default `'check'`), `children: ReactNode` | Single row inside `<CheckListCard>`. |
| `<TradeoffGrid>` | `children: ReactNode` | Two-column grid container for `<TradeoffCard>` items. |
| `<TradeoffCard>` | `kind: 'benefits' \| 'costs' \| 'alternatives' \| 'chosen'`, `label?: string`, `children: ReactNode` | Single trade-off card inside `<TradeoffGrid>`. |
| `<ConceptCards>` | `cols?: 2 \| 3` (default `2`), `children: ReactNode` | Grid container for `<ConceptCard>` items. |
| `<ConceptCard>` | `title: string`, `tone?: VisualBlockTone` (default `'info'`), `badge?: string`, `code?: string`, `children: ReactNode` | Color-coded rule, safety, or concept card with icon and optional badge/code chip. |
| `<StepFlow>` | `cols?: 2 \| 3 \| 4 \| 5` (default `3`), `label?: string` (default `'Process steps'`), `children: ReactNode` | Numbered step cards (`01 -> 02 -> 03`) with desktop chevrons on 2 to 3 columns. |
| `<StepFlowItem>` | `step: string`, `title: string`, `tone?: VisualBlockTone` (default `'bun'`), `children: ReactNode` | Single numbered item inside `<StepFlow>`. |
| `<DecisionCards>` | `cols?: 2 \| 3` (default `2`), `variant?: 'stack' \| 'grid'` (default `'stack'`), `children: ReactNode` | Trade-off decision cards container. |
| `<DecisionCard>` | `verdict?: 'use' \| 'avoid' \| 'alt'` (default `'use'`), `title?: string`, `pillLabel?: string`, `bestFor?: string`, `children: ReactNode` | Single verdict card (`Use when`, `Avoid when`, `Choose when`). |
| `<MistakeList>` | `children: ReactNode` | Container for expandable `<Mistake>` troubleshooting disclosures. |
| `<Mistake>` | `severity?: 'warn' \| 'error' \| 'info'` (default `'warn'`), `title: string`, `symptom: string`, `cause: string`, `fix: string` | Collapsible failure diagnosis card with inline code token highlighting. |
| `<DisclosureList>` | `label?: string` (default `'Common mistakes'`), `children: ReactNode` | Accessible container for `<DisclosureItem>` disclosures. |
| `<DisclosureItem>` | `title: string`, `tone?: 'warn' \| 'err' \| 'info'` (default `'info'`), `defaultOpen?: boolean` (default `false`), `children: ReactNode` | Expandable disclosure card for notes, edge cases, or common mistakes. |

`VisualBlockTone` is `'fn' | 'cls' | 'bun' | 'ok' | 'warn' | 'err' | 'info'`.

All visual-block components (`CheckListCard`, `TradeoffGrid`, `ConceptCards`, `StepFlow`, `DecisionCards`, `DisclosureList`) are Server Components using `--ds-*` OKLCH tokens. `sanitizeLLMMarkdown()` in `apps/website/src/lib/source.ts` converts them to Markdown bullets and numbered items for `/llms-*.txt`.

## Mandatory `axFallback` on `<DiagramFrame>`

Always pass an inline `axFallback` string or template literal on every `<DiagramFrame>`.

```mdx
<DiagramFrame
  title="Route lookup decision order"
  mode="mermaid"
  track="fn"
  chart={`flowchart LR
    A[Request path] --> B{Static match}
    B -->|Yes| C[Run handler]
    B -->|No| D{Param constraint}
  `}
  axFallback={`Route lookup splits path on '/': #1 static segment, #2 constrained :param, #3 wildcard *.`}
/>
```

`apps/website/src/lib/source.ts` (`extractDiagramFallbacks`) matches only inline `axFallback="..."` or ``axFallback={`...`}`` and inline `title="..."` literals when generating `/llms.txt`, `/llms-functional.txt`, `/llms-class.txt`, and `/llms-full.txt`. Variables drop silently. The component also renders `axFallback` in a hidden `data-ax-diagram-fallback="true"` element and toggles it from the `Text` button.

## Prebuilt zero-prop visualizers

Embed directly inside MDX with no props (all exported from `apps/website/src/mdx-components.tsx`):

| Component | Subject |
|---|---|
| `<ErrorExplorer />` | Searchable, filterable (`All`, `4xx`, `5xx`) catalog of error codes backed by `public/errors.json` with dev vs prod JSON panes and permalinks. |
| `<SegmentTrieVisualizer />` | Interactive O(depth) Segment Trie URL matching (`#1` static, `#2` `:param<int>`, `#3` `*`). |
| `<MiddlewareOnionVisualizer />` | Inbound and outbound middleware unwinding, registration order, and 401 short-circuits. |
| `<ErrorShieldVisualizer />` | Dev diagnostics vs prod redaction and CLI error verification command. |
| `<ContextAnatomyVisualizer />` | Route params, lazy query parsing, `ctx.get()`, bounded JSON reading, Web Response builders. |
| `<ClassPipelineVisualizer />` | `nextrush/class` order: Middleware -> `@UseGuard` -> `@UseInterceptor` -> Handler -> `@UseFilter`. |
| `<DiScopeVisualizer />` | Singleton vs request-scoped DI lifetime and `onRequestEnd()` cleanup. |
| `<ValidationGateVisualizer />` | Standard Schema (Zod/Valibot) pre-handler gate returning HTTP 400 `VALIDATION_ERROR`. |
| `<SseStreamVisualizer />` | Web-Standard SSE token streaming, `Last-Event-ID` resume, and `AbortSignal` abort. |
| `<RuntimeAdapterVisualizer />` | Runtime sockets forwarding standard Web `Request` objects to `app.fetch`. |
| `<RuntimeDiffStrip />` | Import and boot diffs across Bun, Node >= 24, Edge, Lambda, and Deno. |
| `<ContractStrip />` | Interactive wire-request to handler to wire-response token mapping. |
| `<MotionStage />` (alias `<RequestFlightVisualizer />`) | Interactive 3D request flight timeline. |
| `<CodeWorkbench />` | Multi-file interactive code preview (includes `onAppError` example). |
| `<TerminalPreview />` | Replayable CLI command output window. |
| `<SearchPreview />` | Documentation search UI preview. |
| `<ProseSpecimen />` | 64ch reading-rhythm comparison widget. |

Note: `VisualStage`, `HighlightedBlock`, and `HighlightedLine` are internal authoring helpers in `components/visuals/index.ts`. They are not registered in `mdx-components.tsx`, so do not use them directly inside `.mdx` pages.

## Deprecated (do not use)

Do not introduce these legacy components into new or rewritten MDX pages. Replace them on sight:

| Legacy tag | Replacement in Design System v7.0 |
|---|---|
| `<Callout>` | `<CheckListCard tone="info\|warn\|err">` or `<DisclosureItem tone="info\|warn\|err">` |
| `<TypeTable>` | `<ApiTable>` |
| `<PackageInstall>` | `<InstallPill>` |
| `<GuideAccordion>` | `<DisclosureList>` / `<DisclosureItem>` |
| `<RuntimeSupport>` | `<RuntimeDiffStrip />` or `<ApiTable>` |
| `<SupportNote>` | `<CheckListCard tone="info\|warn">` |
| Raw `<Mermaid>` | `<DiagramFrame mode="mermaid" axFallback={...} />` |
| `<Takeaways>` | `<CheckListCard tone="ok">` with `<CheckItem>` rows |
| `<MentalModelFlow>` | `<StepFlow>` / `<StepFlowItem>` |
| `<ScaffoldCommand>` | `<TerminalRun>` or `<InstallPill defaultMode="create" />` |
| `<WizardFlow>` | `<PipelineStepper variant="setup" />` or `<StepFlow>` |
| `<SetupTimeline>` | `<PipelineStepper variant="setup" />` or `<StepFlow>` |
| `<DocStatStrip>` | 3 to 4 `<DocHeroPill>`s inside `<DocHero>` (no duplicate read-time badges) |
| Legacy `*Explorer`s (`TrieExplorer`, `OnionExplorer`, `LifecycleExplorer`, `AppLifecycleExplorer`, `ThrowWaysExplorer`, `ExtensionExplorer`, `ScopesExplorer`, `ClsTimelineExplorer`, `GuardChainExplorer`, `InterceptorExplorer`, `FilterFlowExplorer`, `HookLifecycleExplorer`, `RequestJourneyExplorer`, `MapperJourneyExplorer`, `StreamFlowExplorer`, `ModulesExplorer`, `PipelineExplorer`, `BridgeExplorer`) | Use the matching v7.0 zero-prop visualizer (`<SegmentTrieVisualizer />`, `<MiddlewareOnionVisualizer />`, `<ErrorShieldVisualizer />`, `<ContextAnatomyVisualizer />`, `<ClassPipelineVisualizer />`, `<DiScopeVisualizer />`, `<ValidationGateVisualizer />`, `<SseStreamVisualizer />`, `<RuntimeAdapterVisualizer />`, `<ErrorExplorer />`, `<ProjectExplorer />`, or `<MotionStage />`). |
