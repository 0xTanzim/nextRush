# Deliverable Templates

Load **only the template matching the current finding**. Keep full investigation reports (`dogfood-reports/<YYYY-MM-DD>-<slug>.md`) separate from concise GitHub issues.

---

## 1. GitHub Bug Report (`bug_report.yml`)

- **Template URL:** https://github.com/0xTanzim/nextRush/issues/new?template=bug_report.yml
- **Default label:** `bug`
- **Title format:** `[Bug]: <concise symptom in area/package>`

```markdown
### Checklist
- [x] Searched existing issues (`<query>` -> `<no match | related #N>`)
- [x] Confirmed exact installed NextRush version below

### Environment
- **NextRush Version:** `<exact version from lockfile>`
- **Packages Involved:** `<@nextrush/...>`
- **Runtime & Version:** `<Node.js vX / Bun X / Deno X / workerd / Edge>`
- **Package Manager:** `<pnpm | bun | npm | yarn>`
- **OS:** `<Linux | macOS | Windows>`

### Bug Description
<1-3 sentences: what broke and in what scenario.>

### Expected Behavior
<What should happen according to docs, types, or contract.>

### Actual Behavior
<What actually happened, including HTTP status and error `.code` if present.>

### Steps to Reproduce
1. <Step 1>
2. <Step 2>
3. <Observe ...>

### Minimal Reproduction Code
```typescript
// Synthetic, redacted repro (prefer toFetchHandler(app) from 'nextrush/fetch')
```

### Logs / Stack Trace / `agent-report.v2`
```text
<Redacted output>
```

### Suspected Root Cause / Direction (Optional)
- **Verified:** `<file:line or observed behavior>`
- **Hypothesis:** `<untested guess>`
- **Suggested direction:** `<optional fix hint>`
```

---

## 2. GitHub Feature Request (`feature_request.yml`)

- **Template URL:** https://github.com/0xTanzim/nextRush/issues/new?template=feature_request.yml
- **Default label:** `enhancement`
- **Title format:** `[Feature]: <capability or framework improvement>`

```markdown
### Checklist
- [x] Searched existing issues & discussions (`<query>` -> `<no match | related #N>`)
- [x] Verified existing NextRush packages do not already cover this (`<checked packages>`)

### Related Area
`<Core | Routing | Middleware | Extensions | CLI | Configuration | Performance | Documentation | Testing | Other>`

### Problem Statement
<What real app problem is blocked or overly complex today? State category: Missing Capability / DX / AX / Integration / Migration.>

### Use Case
<Who hits this, how often, and what happens without it.>

### Evidence & Friction Tax
- **Installed version & runtime:** `<nextrush X / @nextrush/... X / runtime>`
- **Current workaround:** `<LOC, files touched, retry count>`
- **Before (current app code):**
```typescript
// Minimal synthetic example
```

### Proposed Solution
<Framework-level behavior, target package (core vs optional vs adapter), and after example.>

```typescript
// Proposed ergonomic API sketch
```

### Alternatives Considered
1. **Option A (Minimal):** <description, pros, cons>
2. **Option B (Structural):** <description, pros, cons>
3. **Keep in app code:** <why this is or is not sufficient>

### Acceptance Criteria
- [ ] <Observable invariant 1>
- [ ] <Observable invariant 2>
- [ ] <Error / security / runtime portability invariant>

### Additional Context
<Links to local report, related issues, or open questions for the NextRush team.>
```

---

## 3. DX / AX Improvement Proposal (Local Report Section)

Use when code works today, but boilerplate, defaults, or confusing errors slow developers and agents down.

```markdown
## DX / AX Proposal: <Title>
- **Category:** `<DX Problem | AX Gap | API Design | Documentation>`
- **Packages checked:** `<list>`
- **Current workflow:** <ordered steps a developer/agent must take today>
- **Measured friction tax:** <LOC repeated, files touched, agent retries/wrong guesses>
- **Source of complexity:** <why the framework pushed this onto app code>
- **Proposed simplification (Before / After):**
  - Before: `<snippet>`
  - After: `<snippet>`
- **Error / introspection contract (AX):** <proposed `.code`, fix hint, CLI output if relevant>
- **Compatibility & trade-offs:** <breaking vs additive, bundle/runtime impact>
```

---

## 4. Technical Design / Architecture Proposal (RFC-Lite)

Use for multi-package changes or structural limitations. Strong proposals can later be promoted into `docs/RFC/TEMPLATE.md` by the NextRush team.

```markdown
## Technical Design: <Title>
- **Existing architecture:** <how current packages/flows work, with file:line>
- **Identified limitation:** <verified constraint or repeated failure>
- **Goals / Non-goals:** <explicit boundary>
- **Competing options (2+):**
  | Option | Package owner | DX / AX | Portability | Perf / Bundle | Complexity | Migration |
  |---|---|---|---|---|---|---|
  | A | | | | | | |
  | B | | | | | | |
- **Recommended direction & why:** <mechanism + trade-offs>
- **API & error contract:** <types, signatures, error codes>
- **Security, concurrency, lifecycle & testing notes:** <risks + verification sketch>
- **Open questions for NextRush team:** <ecosystem research, roadmap decisions>
```

---

## 5. Migration Gap Analysis

Use when migrating an app from Laravel, NestJS, Express, Fastify, or Koa to NextRush.

```markdown
## Migration Gap Analysis: <Source Framework> -> NextRush
- **App context & installed NextRush versions:** <summary + versions>
- **Note:** Verify real usage patterns, not just decorator/import counts.

| Source Capability | Consumer Usage | NextRush Equivalent | Status | Gap / Blocker | Recommended Action |
|---|---|---|---|---|---|
| `<e.g. DTO validation>` | `<actual usage>` | `<@nextrush/validation / @nextrush/class>` | `Supported / Partial / Missing` | `<exact gap>` | `App migration / Docs / Feature issue` |

### Split Actions
- **App-side migration only:** <items that need no framework change>
- **Separate GitHub issues to draft:** <1 row per genuine framework gap>
- **Open questions:** <items needing team verification>
```
