# Design System v7.0 MDX primitives

Every component below is exported from `apps/website/src/components/visuals/index.ts` and registered in `apps/website/src/mdx-components.tsx`. Re-check source props before using a component in a new pattern.

## Parameterized primitives

Keep all props inline in MDX so diffs stay readable and static extractors capture text fallbacks.

| Component | Exact props (source-verified) | Use for |
|---|---|---|
| `<DiagramFrame>` | `title`, `mode` (`'mermaid' \| 'schematic'`), `chart?`, `children?`, `caption?`, `track?` (`'fn' \| 'cls' \| 'shared'`), `legend?` (`{ label, tone }[]`), `axFallback?` | Mermaid charts or custom schematics with zoom, source toggle, copy, and plain-text fallback. |
| `<ApiTable>` | `title?`, `rows` (`{ name, type, defaultValue?, required?, deprecated?, behavior, anchor? }[]`), `caption?`, `track?` | Exact API options, envelope fields, or defaults. Auto-shows search filter at `rows.length >= 8`. |
| `<PatternCompare>` | `title`, `track?`, `avoid` (`{ label, filename?, code, consequence }`), `use` (`{ label, filename?, code, consequence }`), `copyAvoid?` | Side-by-side anti-pattern vs recommended pattern with explicit consequences. |
| `<AnatomyCanvas>` | `title`, `filename`, `lines` (`string[]`), `callouts` (`{ id, pin, line, title, detail, badge? }[]`), `track?` | Line-pinned interactive code walkthrough with keyboard navigation. |
| `<PipelineStepper>` | `steps` (`{ id, label, sub?, state, detail?, command?, verifyLabel?, meta? }[]`), `variant?` (`'pipeline' \| 'setup'`), `detour?`, `selectedIndex?`, `onSelectStep?`, `label?` | Linear step rails with optional error/bypass detour arc. `state`: `'pending' \| 'active' \| 'done' \| 'bypassed' \| 'error'`. |
| `<LookupTraceCompare>` | `trieLookups`, `flatChecks`, `rows` (`{ line, pattern, handler, status }[]`), `onSelectLine?` | Trie lookup hops vs linear scan checks. `status`: `'matched' \| 'checked' \| 'rejected' \| 'skipped'`. |
| `<InstallPill>` | `pkg?` (default `'nextrush'`), `defaultMode?` (`'add' \| 'create'`) | Package-manager switcher ordered `bun`, `pnpm`, `npm`, `yarn`. |
| `<ProjectExplorer>` | `initialTrack?` (`'fn' \| 'cls'`, default `'fn'`) | Interactive file-tree and snippet explorer comparing project layouts. |
| `<ConceptCards>` / `<ConceptCard>` | Grid: `cols?` (`2 \| 3`, default `2`). Card: `title`, `tone?` (`'fn' \| 'cls' \| 'bun' \| 'ok' \| 'warn' \| 'err' \| 'info'`, default `'info'`), `badge?`, `code?` | Color-coded rule, safety, or concept cards with a 3px left accent rail, tinted header, and icon. |
| `<StepFlow>` / `<StepFlowItem>` | Flow: `cols?` (`2 \| 3 \| 4 \| 5`, default `3`), `label?`. Item: `step`, `title`, `tone?` (default `'bun'`) | Calm, non-animated numbered step cards (`01 -> 02 -> 03`) with desktop chevrons on 2-3 cols. |
| `<DecisionCards>` / `<DecisionCard>` | Grid: `cols?` (`2 \| 3`, default `2`). Card: `verdict?` (`'use' \| 'avoid' \| 'alt'`, default `'use'`), `title`, `bestFor?` | Trade-off cards with a 3px top rail and non-color verdict pill (`Use when`, `Avoid when`, `Alternative`). |

All six visual-block components are Server Components using `--ds-*` OKLCH tokens. `sanitizeLLMMarkdown()` in `apps/website/src/lib/source.ts` converts them to Markdown bullets and numbered items for `/llms-*.txt`.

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
