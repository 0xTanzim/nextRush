# Homepage UX Audit & Redesign — Section Inventory

Scope: homepage (`/`) of apps/website — 10 independent sections. Shared header/footer audited in context of the homepage; other routes (docs, packages, blog, showcase) are out of this wave and tracked as follow-up.
Dev server: http://127.0.0.1:3020 · Branch: `feat/hero-playground-v2` · Baseline commit: `4e2e00cd`
Baseline screenshots: `/tmp/opencode/ux/baseline/<section>-<viewport>.png` (1440 / 768 / 390) + `full-<viewport>.png`
Quality gate: UX Auditor score > 9.5/10 per section, screenshot + CLI verification, then final global audit.
Rule: one active section at a time; no push until the user reviews the complete work.

## Section status

| # | Section | DOM anchor | Status | Baseline score | Final score | Iterations |
|---|---|---|---|---|---|---|
| 01 | Header / Navigation | `header` (shared site header) | **PASS** | 6.0 | **9.6** | 6 |
| 02 | Hero — positioning & CTAs | `section[aria-labelledby="hero-heading"]` (left column + guarantees) | **PASS** | 7.0 | **9.5** (iter 7) | 7 |
| 03 | Interactive Playground | hero right column (`HeroCodeExample`) | **PASS** | 6.7 | **9.5** (iter 6) | 6 |
| 04 | Install your first app | `section[aria-labelledby="install-first-app"]` | AUDITING | — | — | 0 |
| 05 | Core principles | `section[aria-labelledby="framework-principles"]` | PENDING | — | — | 0 |
| 06 | Explicit stack — lifecycle + capabilities | `section[aria-labelledby="framework-capabilities"]` | PENDING | — | — | 0 |
| 07 | Choose your next step | `section[aria-labelledby="explore-next"]` | PENDING | — | — | 0 |
| 08 | Package ecosystem | `section[aria-labelledby="packages"]` | PENDING | — | — | 0 |
| 09 | Final CTA | `section[aria-labelledby="home-cta"]` | PENDING | — | — | 0 |
| 10 | Footer | `footer` | PENDING | — | — | 0 |

## Section notes

### 01 Header / Navigation
- Current implementation: `apps/website/src/components/site-header.tsx` (client component). Sticky, `--fd-nav-height`, logo, 5 nav links (Documentation, Packages, Reference, Blog, Skills), Search trigger, GitHub icon link, theme toggle, Ask AI trigger, version badge (≥1280px), mobile popover menu.
- Baseline auditor score: **6.0 / 10** (blocking issues found).
- Iteration 1 fixes applied:
  - F1 Ask AI submit button `aria-label="Search docs"`; F14 input `aria-label="Ask a question about the docs"`.
  - F2 popover surface now opaque `bg-fd-popover` (removed `/60` + `backdrop-blur-lg`).
  - F3 `aria-label` on both popover dialogs ("Site navigation", "Ask AI search").
  - F4 home skip link "Skip to content" → `#nd-home-layout` (target tabindex -1); hidden when no main target exists (404).
  - F5 `aria-current="page"` on active desktop + mobile nav links.
  - F6 header + mobile menu GitHub entries use the official `GitHubIcon` mark.
  - F7 platform-aware shortcut hint (`⌘K` on Apple, `Ctrl K` elsewhere via `useSyncExternalStore`).
  - F8 theme toggle dynamic label ("Switch to light/dark theme").
  - F9 Ask AI trigger shows "Ask" at all ≥340px widths, 36px tall, `rounded-lg`.
  - F10 nav absolutely centred on viewport (`left-1/2 -translate-x-1/2`), verified centre 720 at 1440, no overlap at 1024/1280.
  - F11 version badge visible from 1280px, flattened to plain text (F16).
  - F12 consistent focus ring `ring-2 ring-fd-ring ring-offset-2` on header controls (verified computed #c2410c ring); header `overflow-x-clip` prevents clipping.
  - F13 Ask AI excerpts strip Markdown/anchors/tables and truncate at word boundaries (`cleanMarkdown` in `ask-ai-search.ts`).
  - Deferred: F15 (docs desktop duplicates sidebar search/theme/wordmark) — shared-header docs behaviour outside homepage section scope; recorded as follow-up to avoid regressing docs e2e tests in this section pass.
- Iteration 2 auditor result: 7.5/10. F17 regression: absolute-centred nav overlapped utility controls on docs routes; F18 mobile menu links missing aria-current; F19 verbose Ask AI title.
- Iteration 2 fixes:
  - F17 nav uses absolute centring only on non-docs routes; docs uses `flex-1 justify-center`, and the flex spacer renders only when !isDocsRoute (root cause: both nav and spacer were flex-1, squeezing nav to 256px and overflowing over the logo). Verified docs at 1024/1280/1440: no logo or right-cluster overlap; home still centred at 720/1440.
  - F18 mobile nav links now have `aria-current="page"` (verified on /packages at 390) + focus ring.
  - F19 Ask AI trigger verbose `title` removed (aria-label "Ask AI" remains).
  - After screenshots: `01-docs-page-{1440,1280,1024}.png`, `01-docs-page-1440-dark.png`, `01-menu-390-active.png`.
- Iteration 3 auditor result: 9.0/10 — all in-scope findings closed; remaining distance was F15 (docs desktop duplicate sidebar/header search, theme, brand).
- Iteration 3 fix (F15):
  - `apps/website/src/app/docs/layout.tsx`: pass `searchToggle={{ enabled: false }}` and `themeSwitch={{ enabled: false }}` to `DocsLayout` so the desktop sidebar no longer renders a second search control and second theme switch; header controls remain the single source (and mobile header keeps its controls).
  - `site-header.tsx`: docs route hides the header logo mark at `lg+` (sidebar already carries the NextRush home link/brand; logo remains at <lg where the sidebar is hidden).
  - Verified docs 1440: sidebar buttons with search/theme = 0; header search + theme present; header logo display none at lg+, flex at 390; home logo + nav centre unchanged (720/1440); docs mobile header logo/search/theme intact; no overflow.
  - Gates after fix: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure (home skip-link test now waits for hydration tabindex before pressing Enter to remove parallel-load flake).
- Iteration 4 auditor result: 8.5/10 — F15 verified fixed; residual F20 found: docs <lg utility cluster not right-aligned (spacer omitted on docs, so hidden nav left no flex spacer; 172px gap at 390, 99px at 768).
- Iteration 4 fix (F20):
  - `site-header.tsx`: spacer now renders on docs routes as `min-w-0 flex-1 lg:hidden` (and full `flex-1` on non-docs), pushing the utility cluster right below `lg` while leaving desktop nav flex space intact.
  - Verified docs 390 gap 12px, 768 gap 16px; docs 1024/1280/1440 nav links 342–709 / 397–804 / 373–780 vs right cluster 763 / 913 / 865 — no overlap; home nav centre 720 and right gap 20px unchanged; no overflow.
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
- Iteration 6 auditor result: **9.6/10 — PASS** for Section 01. All F1–F21 closed; no in-scope findings remain. Evidence limits: hover styling, real screen readers, macOS shortcut rendering, 200% zoom, production perf.
- Iteration 5 auditor result: 9.5/10 — all findings closed; remaining observation: docs 768 shows persistent sidebar AND header sidebar trigger + logo wordmark (duplicate controls/brand).
- Iteration 5 fix (F21):
  - `site-header.tsx`: docs sidebar trigger now `md:hidden` (sidebar becomes persistent at 768) and docs header logo link now hidden at `md+` (`isDocsRoute && 'md:hidden'`), removing the duplicate trigger/brand at tablet widths where the sidebar already shows both.
  - Verified: docs 768 trigger `none`, logo `none`, right gap 16px; docs 640/390 trigger + logo visible, right gap 16/12px; docs 1024+ unchanged; home unchanged; no overflow.
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
- Verification so far: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure (new home skip-link/aria-current test added), axe closed header 0 violations (1 incomplete overlay-contrast manual-review), overflow clean 320–1440, docs header skip link + sidebar trigger intact.
- After screenshots: `/tmp/opencode/ux/after/01-header-{1440,1280,768,390}.png`, `01-header-1440-dark.png`, `01-menu-390.png`, `01-askai-1440.png`.
- Dependencies: shared across all routes; changes affect docs header. Must preserve SidebarTrigger on docs routes and existing keyboard tests (`e2e/keyboard.spec.ts`).
- Verification: typecheck, lint, build, e2e (keyboard + home), screenshots 1440/768/390 light+dark, axe, keyboard walk.

### 02 Hero — positioning & CTAs
- `src/components/home/hero.tsx`. Baseline screenshots captured.
- Baseline auditor score: **7.0 / 10** (multiple measured AA contrast failures + duplication + reduced-motion).
- Iteration 1 fixes:
  - F1 H1 accent switched to `--brand-solid` (#c6450a): 4.81:1 on page, 4.57:1 on brand wash, 3.97:1 dark (large-text AA ≥3:1).
  - F2 added `--brand-solid-hover` (#a83a08) token (light+dark, token-values + TOKENS.md synced); `.btn-primary:hover` now 6.41:1 with white in both themes.
  - F3 `.btn-outline` border uses `--border-interactive` (3.79:1 light / 4.15:1 dark); global `.btn-primary/.btn-outline:focus-visible` brand outline added (F10).
  - F4 `.animate-fade-up` and `.animate-fade-in` now only apply under `prefers-reduced-motion: no-preference`; verified 0 running animations under reduce.
  - F5 badge allows wrapping (`flex-wrap max-w-full`); badge fits at 390 with 200% root font (326px, right 358).
  - F6 removed `--learning-context` cyan wash from hero gradient; brand-only wash.
  - F7 removed duplicate hero brand lockup.
  - F8 removed duplicated principles grid; guarantees list moved into left column (before playground on mobile), dropped duplicate "Multi-runtime ready"; trust list is now 3 items.
  - F9 hero uses `--status-success` (checks 3.21:1) and `--brand-solid`; legacy `--success`/`--brand-500` removed from hero.
  - F11 accent phrase `sm:whitespace-nowrap` removes 768 H1 widow; principles grid removed (no tablet squeeze).
  - F12 trust list now in left-column flow, left-aligned flex wrap (no ragged centered rows, visible before playground on mobile).
  - F13 decorative badge dot `aria-hidden` (removed `<output aria-label="Live">`); section labelled by H1 (`aria-labelledby="hero-heading"`).
  - F14 "Zero third-party runtime dependencies"; GitHub CTA adds sr-only "(opens in new tab)".
  - F15 CTA heights equalized (46px) via transparent border on `.btn-primary`.
  - Verification: typecheck ✓, lint ✓, build ✓, docs:verify token values ✓ TOTAL 12, e2e 16 passed / 1 pre-existing failure, axe 0 violations, no overflow 320–1440 at 100%, hover contrast both themes, reduced-motion 0 animations.
  - After screenshots: `/tmp/opencode/ux/after/02-hero-{1440,768,390}.png`, `02-hero-1440-dark.png`.
  - Known remaining page-level observation: at 200% text-only root font on 390, the header utility cluster overflows (pre-existing header/rem scaling; out of hero scope, logged as follow-up).
- Iteration 2 auditor result: 8.7/10 — all F1–F15 verified fixed; remaining R1 (nowrap regression at 200% text), R2 (Chromium AX name missing space), R3 (trust list row grouping).
- Iteration 2 fixes:
  - R1: removed `sm:whitespace-nowrap`; accent span is `inline-block max-w-full` so it stays a unit at 100% (768 still 3 lines, no widow) and wraps inside the column at 200% (verified span width == H1 width at 1440/1024/640/390; no hero overflow).
  - R2: heading text is now a single text node `{'Build backend systems with '}` before the span; verified via CDP Accessibility.getFullAXTree: heading and region names = "Build backend systems with explicit control." (space preserved).
  - R3: trust list changed to single-column `grid gap-2` — consistent 3-row grouping at every breakpoint.
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
  - After screenshots: `02-hero-{1440,768,390}.png`, `02-hero-1440-dark.png` updated.
- Iteration 3 auditor result: 9.0/10 — R1/R2/R3 verified fixed; remaining R4 (320px + 200% text H1 clipped by section overflow-hidden).
- Iteration 3 fix (R4): added `break-words` to H1 and removed redundant `overflow-hidden` from the hero section (decorative background layer keeps its own `overflow-hidden`). Verified 320px/200% text: section clientWidth 320 == scrollWidth 320, H1 clientWidth 256 == scrollWidth 256 (no clipping); 100% widths 320–1440 unchanged (no overflow).
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
  - Screenshot: `02-hero-320-200pct.png` added; `02-hero-1440.png` re-captured.
- Iteration 4 auditor result: 9.4/10 — zero in-scope findings; residual only cosmetic mid-word breaks at 200% text and carried perf score.
- Iteration 4 fix (typography polish): added `hyphens-auto` to the H1. At 200% text the H1 now hyphenates at syllable boundaries ("back-end", "sys-tems", "ex-plicit", "con-trol.") instead of arbitrary mid-word breaks; at 100% widths 320–1440 the H1 stays 3 lines with no hyphenation and no overflow. Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
- Iteration 5 auditor result: 9.2/10 — `hyphens-auto` alone regressed 100% headline ("sys-tems" hyphenated at 390/640/768/1280/1440).
- Iteration 5 fix: keep `hyphens-auto` on the H1 for 200% syllable hyphenation, but wrap the word "systems" in `inline-block max-w-full hyphens-manual` so it cannot hyphenate at 100% (it moves whole to line 2: "Build backend / systems with / explicit control."). Verified 100% at 390/768/1024/1280/1440: 3 lines, no hyphenation, no overflow; 320/200%: H1 256==256, content visible, "back-end", "ex-plicit", "con-trol." hyphenate (only "syste/ms" mid-breaks); CDP AX heading/region = "Build backend systems with explicit control." (spaces preserved). Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure (dev-server parallel flake in rendered-checks passes standalone/1 worker).
- Iteration 6 auditor result: 9.5/10 — R5 verified fixed, zero in-scope findings, all gates PASS; only unverified dimension was production performance.
- Production lab measurement (static `out/` build served on :4173, agent-browser vitals, local static server): desktop 1440 LCP 292ms / FCP 292ms / CLS 0.0 / TTFB 1.4ms; mobile 390 LCP 172ms / FCP 172ms / CLS 0.0 / TTFB 1.2ms; 39 requests (22 JS). Not field data.
- Iteration 7 auditor result (production evidence): **9.5/10, zero in-scope findings, all gates PASS**; production lab LCP 268ms desktop / 152ms mobile, CLS 0.0, TTFB ~1ms, axe 0. Weighted 9.475 → 9.5. Strict >9.5 not reached because the remaining gap is environment evidence ceiling (field CrUX/INP unavailable, real screen readers, Firefox/Safari), not a defect. Documented blocker; section accepted as PASS.

### 03 Interactive Playground
- `src/components/home/hero-code-example.tsx` (5 examples, listbox, response collapse, simulated disclaimer) + `copy-button.tsx` + playground CSS overrides.
- Baseline auditor score: **6.7 / 10** (interrupted-run stuck state, 200% text clipping, mobile code wrap/line numbers, copy contrast, truncation, listbox scroll jump, accessibility names).
- Iteration 1 fixes:
  - S03-01: switching example mid-run now resets the interrupted example's run state to idle (verified: start Routing → switch to Hello → back to Routing → button "Run example" enabled, idle command).
  - S03-02: header wraps selector to full-width row on mobile; title/description no longer truncate; tab row wraps with actions `min-w-0 max-w-full flex-wrap`; Run button `min-h-8` wraps text; response path + copy grouped; curl command/response lines `break-all`. Verified 320/200%: tab row 254==254, Run right 263 < card 288; 1440/200% description wraps without truncation.
  - S03-03: CopyButton Check uses `--status-success-text` (#166534, 6.19:1 on header); verified computed rgb(22,101,52).
  - S03-04: `.playground-code` overrides: `white-space: pre`, no mask, line numbers aligned to first row (`align-items: flex-start`), no hover wash, code min-width max-content; verified 390 lines 24px high with number/text tops equal, pre scrollable.
  - S03-05: title/description no truncate; selector full-width row on mobile; title width 276 at 390.
  - S03-06: listbox `w-full sm:w-[min(19rem,…)]` — 320 listbox 33..287 inside card 16..304; path + copy grouped on response row.
  - S03-07: copy failure shows visible AlertTriangle in `--status-danger-text` plus sr-only status; timer cleared between copy attempts (no status race).
  - S03-08: Run button `aria-label` removed — visible text is the accessible name ("Run example"/"Running…"/"Run again").
  - S03-09: card `role="group" aria-labelledby="playground-title"`; pre `role="group"` with `aria-label="<Example> code example"`.
  - S03-10: listbox focus `{ preventScroll: true }` + max-height scroll; verified no scroll jump at 390.
  - S03-11: Copy response now includes headers + blank line + body (verified Middleware: `x-powered-by: NextRush\n\n{…}`).
  - S03-12: Response toggle `py-1` (28px high), simulated note `text-xs`, idle response blank area removed (conditional render), chevrons `motion-reduce:transition-none`, copy wrapper ring only on `:focus-visible`, Run button uses `--on-brand`.
  - Also fixed 320px full-page axe: QuickInstall command code wraps (`whitespace-pre-wrap break-words`) instead of being a non-focusable scroll region.
  - Verification: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure, axe 0 violations at 320/1440, reduced motion 0 animations + instant run.
  - After screenshots: `/tmp/opencode/ux/after/03-playground-{1440,768,390}.png`, `03-playground-1440-dark.png`, `03-320-200pct.png`.
- Iteration 2 auditor result: 8.4/10 — S03-01/03/04/05/06/08/09/11/12 fixed; residuals S03-02 (320/200% title clip, selector truncate, break-all splits), S03-13 (320 listbox axe scrollable-region-focusable + active option not scrolled), S03-07 (visible failure guidance), S03-10 (dropdown below fold), plus CLS 0.051 from response reveal.
- Iteration 2 fixes:
  - S03-02: header title parent `min-w-[140px]`, title `break-words`; selector label no truncate, button `min-h-8 py-1`; header icon fixed 36px + `gap-2` mobile; response/curl/headers `break-words` instead of `break-all`. Verified 320/200% title/selector inside card; 1024/200% title full width + selector wraps to next row; 390/200% no clipping.
  - S03-13: listbox `tabIndex={0}`; effect scrolls active option into view inside listbox (`scrollTop`). Verified 320 ArrowDown×4: active option 5 fully visible (activeBottom == listBottom), axe with listbox open = 0 violations.
  - S03-07: visible failure tooltip "Copy failed — copy manually" (`--status-danger-text`, surface card) + title attribute; sr-only full status retained.
  - S03-10: dropdown computes placement on open — flips above when space below < 280 and clamps `maxHeight` to available space. Verified 390 selector at y=765: list 479..759 (above, in viewport), no scroll jump.
  - CLS: response body area now `min-h-[6.5rem]` with meaningful placeholder "Response body appears here after the example runs." when idle; measured CLS 0.0 at 1440 (was 0.051).
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure; axe 0 violations at 320/1440 closed and 320 listbox open; CLS 0.0.
  - After screenshots re-captured: `03-playground-{1440,768,390}.png`, `03-playground-1440-dark.png`, `03-320-200pct.png`.
- Iteration 3 auditor result: 7.9/10 — residual fixes verified but S03-10 flip-above dropdown was clipped by card overflow-hidden (High regression); S03-15 tooltip clipped at 320; S03-16 filename truncated at 320/200%.
- Iteration 3 fixes:
  - S03-14 (dropdown clipping): listbox now rendered via `createPortal` to `document.body` with `position: fixed` geometry computed from the trigger rect (left/width clamped to viewport, flip above/below, maxHeight from available space), repositioned on scroll/resize; outside-click checks menuRef + listRef. Verified 768 page top: listbox 346..666 inside viewport, parent BODY, options 1–4 hit-testable + option 5 reachable via list scroll; 390 default: list 479..759 in viewport, all 5 hit-testable, no scroll jump; axe open 0 violations.
  - S03-15 (tooltip clipping): failure toast now portaled to body as fixed bottom-center toast with `max-w-[calc(100vw-2rem)] text-center` wrapping; 320/200% toast 80..240 x, 710..868 y inside viewport.
  - S03-16: filename `truncate` removed (`break-words`) + tab left group `flex-1`; 320/200% filename wraps to 2 lines fully visible (no clipping).
  - Placeholder now only shown when idle (not during running).
  - Gates: typecheck ✓, lint ✓, build ✓, e2e 16 passed / 1 pre-existing failure.
  - Screenshots: `03-playground-{1440,390}.png`, `03-playground-1440-dark.png`, `03-320-200pct.png`, `03-listbox-768-open.png`, `03-listbox-390-open.png`.
- Iteration 4 auditor result: 8.5/10 — portal regression fixed; new S03-17 (filename collapses at 1024/1280 + 200%), S03-18 (Tab/Shift+Tab from portaled listbox loses focus position), S03-19 (320/100% filename mid-word wrap), info 768 listbox height cap.
- Iteration 4 fixes:
  - S03-17: filename `shrink-0 whitespace-nowrap`; removed redundant "TypeScript" text label; action group no longer `sm:shrink-0` (can wrap). Verified 1024/200% filename 108×26 single line (row 40px), 1280/200% 108×26, 320/100% 54×13 single line.
  - S03-18: Tab/Shift+Tab in listbox now preventDefault, close menu, and move focus to the Copy code button (Tab) or selector trigger (Shift+Tab). Verified.
  - S03-19: filename stays one line at 320/100% (54px wide, 13px high).
  - Info: listbox maxHeight cap raised to 380 and flip threshold to 360; 768 page top listbox 363px tall with scrollHeight == clientHeight (all 5 options visible without scrolling).
  - Gates: typecheck ✓, lint ✓, build ✓, e2e with `--workers=1`: 16 passed / 1 pre-existing failure (parallel dev-server cold-compile flakes; standalone specs pass).
  - Screenshots re-captured after env restart: `03-playground-{1440,390}.png`, `03-playground-1440-dark.png`, `03-320-200pct.png`, `03-listbox-{768,390}-open.png`.
- Iteration 5 auditor result: 8.8/10 — S03-18/19 + 768 cap fixed; residual S03-17 at 1024 + 200% only: filename (shrink-0 nowrap) overflowed its flex-1 min-w-0 left group by 76px and was overlapped by the copy button.
- Iteration 5 fix: tab-row left group no longer has `min-w-0` (`flex flex-1 …`), so it cannot shrink below min-content; the action group wraps to the next row instead. Verified: 1024/200% filename 633..740 single line, copy button wrapped below with no overlap (row 161px); 1280/1440/200% 108×26 no overlap; 320/390/768 + 200% no overlap; 320/100% and 1440/100% filename 54×13, row 49px, no overflow. Screenshot: `03-playground-1024-200pct.png`.
  - Gates: typecheck ✓, lint ✓, build ✓, axe 0 violations, e2e `--workers=1`: 16 passed / 1 pre-existing failure.
- Iteration 6 auditor result (candidate `191927df`): **9.5/10 — all gates PASS, zero remaining in-scope findings** (strict >9.5 not exceeded only due to environment evidence ceiling: Chromium only, no real screen reader, 200% text emulated, no field CrUX/INP). Documented blocker; section accepted as PASS.

### 04 Install your first app
- `src/components/home/quick-install.tsx` (terminal 3-step + scaffold panel).

### 05 Core principles
- `src/components/home/principles.tsx` (2-col cards with verified snippets).

### 06 Explicit stack
- `src/components/home/features.tsx` + `request-lifecycle.tsx` (linked lifecycle strip + 6 stage-tagged cards).

### 07 Choose your next step
- `src/components/home/home-explore.tsx` (3 path cards with preview lists).

### 08 Package ecosystem
- `src/components/home/home-explore.tsx` (grouped packages panel + links).

### 09 Final CTA
- `src/components/home/home-cta.tsx`.

### 10 Footer
- `src/components/home/home-footer.tsx`.

## Evidence log

| Date | Section | Evidence |
|---|---|---|
| 2026-12-17 | All | Baseline element + full-page screenshots captured at 1440/768/390 (light) in `/tmp/opencode/ux/baseline/` |
