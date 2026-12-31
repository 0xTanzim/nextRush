# ADR-0050: Five-Layer Independent Package Architecture and Caret Workspace Ranges

| Field | Value |
| --- | --- |
| **ID** | ADR-0050 |
| **Title** | Five-layer independent package architecture and caret workspace ranges |
| **Primary group** | `package-governance` |
| **Secondary tags** | `release-process`, `repo-tooling`, `framework-composition` |
| **Status** | Accepted · Implemented |
| **Date** | 2026-12-30 (amended `2026-12-31`: added L3 `@nextrush/tenancy`, `@nextrush/schedule`, and `@nextrush/config`) |
| **Governing RFC** | — (operational package-governance & release-isolation change; governed by OpenSpec `five-layer-independent-release-and-ci`; extended by RFC-064/065/066) |
| **Related** | [ADR-0005](ADR-0005-package-tiers-sealed-surface-deprecation.md), [ADR-0046](ADR-0046-pure-type-only-types-package-and-domain-split.md), `docs/engineering/release-handbook.mdx` |

---

## 1. Context

During the `nextrush@5.0.0-beta.3` release cycle (PRs `#167`–`#169`, release run `52686871397`), changing four packages (`@nextrush/core`, `@nextrush/auth`, `@nextrush/ax`, `@nextrush/body-parser`) caused **44 of 48 publishable packages** to version-bump and republish to npm, invalidating **154 of 203 Turbo Remote Cache tasks** (`76%` miss rate on follow-up workflow PR `#169`).

Source inspection established two coupled root causes:
1. `.changeset/config.json` locked 8 packages — including `@nextrush/types` (fan-in `44`) and `@nextrush/errors` (fan-in `36`) — inside `"fixed"` with `"updateInternalDependencies": "patch"`.
2. `packages/**/package.json` declared `148` exact-pin `"workspace:*"` edges inside `dependencies` and `peerDependencies` (including 4 `peerDependencies` on `@nextrush/cls`, `@nextrush/auth`, and `@nextrush/telemetry`). `@changesets/assemble-release-plan@7.1.0` strips `workspace:*` to an exact pin (`"5.0.0-beta.3"`), forcing cascade bumps on every patch/prerelease even without `"fixed"`.

## 2. Decision

1. **Five-layer downward-only DAG (`L1`–`L5`, 51/51 public packages, 0 upward edges across all 4 dependency fields):**
   - **L1 (6):** `@nextrush/types`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/stage`
   - **L2 (6):** `@nextrush/di`, `@nextrush/cls`, `@nextrush/stream`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/core`
   - **L3 (30):** `packages/middleware/*` (16), `@nextrush/auth`, `@nextrush/tenancy`, `@nextrush/schedule`, `@nextrush/class`, `@nextrush/config`, observability (4), extensions (2), interop (1), `@nextrush/ax`, `@nextrush/testing`
   - **L4 (6):** `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`
   - **L5 (3):** `nextrush`, `@nextrush/dev`, `create-nextrush`
2. **100% independent versioning:** `.changeset/config.json` sets `"fixed": []`, `"linked": []`, and `"updateInternalDependencies": "minor"`. Published npm versions are never downgraded.
3. **Caret workspace protocol discipline (`workspace:^`):** Every publishable package MUST declare internal `dependencies`, `peerDependencies`, and `optionalDependencies` with `workspace:^`, enforced mechanically by rule `no-pinned-workspace-star` in `scripts/validate-architecture-boundaries.ts`.
4. **Canonical workspace & release discovery:** `packages/identity/*` is registered in `pnpm-workspace.yaml`, root `package.json`, and `scripts/create-github-release.ts` (`WORKSPACE_PACKAGE_DIRS`).

## 3. Alternatives Considered

- **Status quo (8-package `fixed` group + `workspace:*`):** Rejected — republishes 44 packages on every core/auth fix and busts Turbo Remote Cache.
- **3-layer split (separate `fixed` group for `types` + `errors`):** Rejected — keeps unnecessary lockstep between `types` and `errors` and leaves `workspace:*` cascades active.
- **4-layer independent model:** Rejected — topological DAG depth analysis (`RT-Depth 0..8`) showed separating L2 Core (`0` intra-layer runtime edges except optional `cls -> peer:di`), L3 Capabilities (incl. observability), L4 Adapters, and L5 Meta/CLI produces zero upward edges across all four dependency fields.

## 4. Consequences

- **Positive:** Single-package patch/prerelease changesets publish exactly **1 package** (verified via real `changeset status` oracle on `@nextrush/auth`, `@nextrush/core`, and `@nextrush/types`), preserving Turbo Remote Cache hits across untouched packages and eliminating peer `ERESOLVE` drift.
- **Positive:** Genuine breaking `major` bumps (e.g. `@nextrush/types@6.0.0`) fail `semver.satisfies('6.0.0', '^5.0.0')`, forcing Changesets to surface incompatible dependents automatically.
- **Trade-off:** Satellite-only releases do not create a canonical `NextRush vX.Y.Z` GitHub Release unless `nextrush` is included in the changeset; per-package npm releases, `CHANGELOG.md` entries, and `@nextrush/<pkg>@<version>` git tags are still published.

## 5. Compliance & Enforcement

- `scripts/validate-architecture-boundaries.ts`: enforces 5-layer `layer-direction`, `no-workspace-cycles`, `@nextrush/types` `0`-dep purity, middleware `!runtime / !stage`, and `no-pinned-workspace-star`.
- `scripts/validate-v5-invariants.ts`: enforces `public-package-count` (`49` public, `49` independent).
- `scripts/verify-release-state.ts`: enforces Changesets baseline and workspace integrity.
- `scripts/create-github-release.ts`: includes `packages/identity` in `WORKSPACE_PACKAGE_DIRS` (tested in `scripts/__tests__/create-github-release.test.ts`).
