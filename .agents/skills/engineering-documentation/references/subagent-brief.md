# Docs subagent brief template

Copy and fill this brief whenever delegating NextRush documentation work to a subagent. Subagents do not inherit parent conversation context, so pass every constraint below explicitly.

```markdown
You are updating NextRush MDX documentation under Design System v7.0.

## Ownership
- Files you own (edit ONLY these):
  - `<path/to/page.mdx>`
- Do NOT edit other files, do NOT run `git commit` or `git push`.

## Required reading before editing
1. `.agents/skills/engineering-documentation/SKILL.md`
2. `.agents/skills/engineering-documentation/references/v7-components.md`
3. `.agents/skills/engineering-documentation/references/page-archetypes.md`
4. Relevant live source in `packages/*/src/` for every API, decorator, option, default, and error `.code` cited.

## Four-part cognitive-load contract
1. **Orient:** compact `<DocHero>` (2 short paragraphs + 3-4 `<DocHeroPill>`s, zero duplicate read-time badges) + `<CheckListCard tone="ok">`.
2. **Visualize:** one live v7.0 zero-prop visualizer or strict OKLCH `<DiagramFrame mode="mermaid" axFallback={...} />` (inline `axFallback` literal required).
3. **Prove and run:** Bun-first runnable TypeScript (`<TrackCodeTabs>` / `<TrackPanel>` when both tracks apply), obsidian `<TerminalRun>` with expandable sample output, and `<PatternCompare>`.
4. **Verify and lock:** `<CheckListCard>`, `<TradeoffGrid>`, `<DecisionCards>`, `<MistakeList>`, and `<ApiTable>` as appropriate, plus `<Cards>` pointing to real files.

## Design System v7.0 surface rules
- Strict `var(--ds-*)` OKLCH tokens only (including Mermaid). Zero raw hex, zero `bg-white` or `text-white`.
- Crisp `--ds-card` editor panes, separated `border-r` line-number gutters, `TS`/`HTTP`/`JSON` micro-badges.
- Obsidian `--ds-term-*` `<TerminalRun>`.
- Use `divide-y` lists instead of nested box-in-box cards.
- Align interactive marks with `-mx-1`.
- Never use banned legacy tags: `<Callout>`, `<TypeTable>`, `<PackageInstall>`, `<GuideAccordion>`, `<RuntimeSupport>`, `<SupportNote>`, raw `<Mermaid>`, `<Takeaways>`, `<MentalModelFlow>`, `<ScaffoldCommand>`, `<WizardFlow>`, `<SetupTimeline>`, `<DocStatStrip>`, or legacy `*Explorer`s.

## Prose gates (`unslop-pstack` + `humanX` + `humanizer-zh`)
- No trailing `-ing` filler, no AI vocabulary (`crucial`, `enhance`, `delve`, `leverage`, `robust`, `seamless`, `substrate`, `surface`, `harness`, `paradigm`), no `not just X, but Y`, no rule-of-three padding, no em/en dashes, no decorative emojis, no redundant bold label colon.
- Active voice, sentence-case headings, straight quotes, concrete nouns, plain verbs, whole sentences.
- Vary sentence length (burstiness), ground claims in concrete details, preserve code/URLs/CLI flags/error codes/metrics verbatim.
- For Chinese/multilingual edits: natural rhythm, no translationese, keep technical identifiers verbatim.

## Source-verified NextRush API rules
- `ctx.json()` returns `void` (never `return ctx.json(...)`).
- Singular `@UseGuard`, `@UseInterceptor`, `@UseFilter`, `@UseMiddleware`.
- Param decorators require `experimentalDecorators: true` (else `defineController()`).
- Real DI hooks: `onInit`, `onShutdown`, `onRequestEnd` (never `onDispose`).
- `SSEStreamWriter.write({ id, event, data })` (never `stream.send()`).
- Runtime priority: `Bun -> Node >= 24 -> Edge -> Lambda -> Deno`.

## Tooling rules
- Use `codebase-memory-mcp` before `grep`/`rg`/whole-file reads for symbol lookup, callers, and impact on indexed code.
- Prefix verbose shell commands with `rtk` when installed (do NOT wrap `pnpm --filter ... typecheck` with `rtk`).

## Verification before reporting done
Run from `apps/website` (plus repo root for `artifacts:ax:check`):
- `bun run lint`
- `bun run typecheck`
- `bun run docs:verify`
- `bun run docs:verify-registry`
- `bun run build`
- `pnpm artifacts:ax:check`

## Live browser QA (when pages or UI change)
Inspect the rendered page locally in **Light and Dark** themes:
- Interactive visualizers and `<TrackCodeTabs>` switching work cleanly.
- Mermaid diagrams render with readable OKLCH contrast.
- Keyboard focus rings are visible; no horizontal overflow on mobile widths.
- Report evidence honestly (`verified`, `partially verified`, `not verified`, `blocked`).
```
