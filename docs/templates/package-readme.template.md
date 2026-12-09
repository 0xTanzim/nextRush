<!--
NEXT RUSH — PUBLISHED PACKAGE README TEMPLATE

PURPOSE
  The public landing page for ONE publishable npm package. This file is copied
  to the package root as README.md and becomes the README shown on npm.

AUDIENCE
  Developers evaluating, installing, integrating, and maintaining this package.
  Keep public usage here. Internal architecture belongs in ARCHITECTURE.md.

PACKAGE-NAME RULE
  Use the exact full npm name in {{NPM_PACKAGE_NAME}}. Do not automatically add
  @nextrush/. Examples include: @nextrush/router, nextrush, create-nextrush.
  Use {{NPM_PACKAGE_NAME_URL_ENCODED}} for URLs that require URL encoding.

DOCUMENTATION DEPTH
  Use the repository's documented README depth profile (Tier 1 / Tier 2 / Tier 3).
  This is documentation depth, NOT the package's API support/stability tier.
  Keep the shared opening and closing identity/navigation consistent. Remove
  optional sections that do not help users of this specific package.

AUTHORING / VERIFICATION
  1. Inspect package.json, exports, public entry points, source, tests, CI and
     the actual published package metadata.
  2. Verify every package name, command, import, option, default, version,
     runtime statement, dependency, link, badge and compatibility claim.
  3. Use a complete, runnable golden-path example. No invented exports,
     pseudo-code, ellipses, hidden setup, or unmentioned companion dependencies.
  4. Remove all comments, placeholders, unused headings and empty sections.
  5. Keep the first screen focused: identity, ecosystem links, install and
     quick start should appear before long-form explanation.
  6. Preview the rendered README on npm (or a faithful npm/GitHub-Markdown
     preview) and inspect it at narrow and wide viewport widths.
  7. Verify all links after publishing and inspect `npm pack --dry-run` output.
     Only use relative links to files confirmed to exist in the published tarball.

RENDERING RULES
  - Prefer portable GitHub Flavored Markdown supported by npm.
  - Do not use Mermaid, custom CSS, scripts, iframes, JavaScript or layout hacks.
  - Avoid wide tables, long unbroken code lines and fixed-width ASCII diagrams.
  - Use short tables only for compact comparisons. Use grouped definitions for
    long API signatures and configuration options.
  - Use `<details>` only for secondary material, never to hide installation,
    required setup, compatibility restrictions or important security warnings.
  - Use absolute URLs for badges and images. Verify every image is useful,
    accessible and stable; do not add decoration that does not explain the API.
  - Do not assume repository-relative links resolve correctly from npm's page.

CONTENT / TRUST RULES
  - Never copy framework-wide claims into a package README without verification.
  - Distinguish package dependencies from recommended integrations.
  - Distinguish officially supported runtimes from runtimes tested in CI.
  - If the manifest, CI, compatibility matrix, website or RFC/ADR disagree, do not
    silently choose one. Flag the conflict for maintainer resolution and avoid
    publishing an unsupported compatibility or stability promise.
  - Distinguish measured performance from expected behaviour or design intent.
  - Do not invent release status, support guarantees, SLAs, response times,
    security claims, benchmark numbers, or migration promises.
  - Explain externally observable guarantees; do not duplicate internal design.
  - The template is a starting point, not a requirement to create filler.
-->

**NextRush · Package documentation**

# `{{NPM_PACKAGE_NAME}}`

> {{ONE_SENTENCE_DESCRIPTION_WITH_PRIMARY_USER_BENEFIT}}

Part of [NextRush](https://nextrush.dev/) — a TypeScript-first backend framework for explicit, composable HTTP APIs.

[Website](https://nextrush.dev/) · [Documentation](https://nextrush.dev/docs) · [Package catalogue](https://nextrush.dev/packages) · [Source](https://github.com/0xTanzim/nextrush)

[![npm version](https://img.shields.io/npm/v/{{NPM_PACKAGE_NAME_URL_ENCODED}})](https://www.npmjs.com/package/{{NPM_PACKAGE_NAME_URL_ENCODED}})
[![license](https://img.shields.io/npm/l/{{NPM_PACKAGE_NAME_URL_ENCODED}})]({{LICENSE_BADGE_TARGET_URL}})
<!-- Add only relevant, working badges: types, CI, bundle size or downloads. Keep the row compact. -->

- **Role:** {{PACKAGE_ROLE}} · **Release status:** {{PACKAGE_RELEASE_STATUS}}
- **API support tier:** {{API_SUPPORT_TIER}} · [Support policy](https://github.com/0xTanzim/nextrush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md)
- **Included in `nextrush`:** {{YES_NO_AND_WHAT_IS_REEXPORTED}} · **Maintenance:** {{MAINTENANCE_STATUS}}
- **Runtime:** {{VERIFIED_RUNTIME_SUPPORT}} · **Requirements:** {{IMPORTANT_ENGINE_OR_PLATFORM_REQUIREMENTS}}

<!-- Keep the facts above short. Put detailed compatibility and support policy below. -->

## Install

```bash
{{PRIMARY_INSTALL_COMMAND}}
```

<!-- Optional. Keep the primary npm command above. Add only package managers you support. -->

<details>
<summary>Other package managers</summary>

```bash
{{PNPM_INSTALL_COMMAND}}
```

```bash
{{YARN_INSTALL_COMMAND}}
```

```bash
{{BUN_INSTALL_COMMAND}}
```

</details>

<!-- Include only when the meta-package relationship affects installation or imports. -->

> **Already using `nextrush`?** {{EXPLAIN_WHETHER_THIS_PACKAGE_IS_INCLUDED_AND_WHEN_DIRECT_INSTALLATION_IS_NEEDED}}

## Quick start

<!--
THE GOLDEN PATH
  The smallest meaningful example that demonstrates the package's primary job.
  It must use real exports and real option names. Include all required setup,
  companion packages, runtime adapters and imports. A reader should be able to
  copy it into a correctly configured project and make it work.
-->

```{{QUICK_START_LANGUAGE}}
{{COMPLETE_RUNNABLE_QUICK_START}}
```

{{ONE_OR_TWO_SENTENCES_EXPLAINING_WHAT_THE_EXAMPLE_DOES}}

<!-- Tier 1: add a TOC when it materially improves navigation. Generate anchors
     from the final headings, and remove entries for omitted optional sections.
     Tier 2/3: omit unless the final README is long enough to need it. -->

<details>
<summary><strong>On this page</strong></summary>

- [Install](#install)
- [Quick start](#quick-start)
- [Overview](#overview)
- [When to use it](#when-to-use-it)
- [Capabilities](#capabilities)
- [Core concepts](#core-concepts)
- [Common tasks](#common-tasks)
- [Public interface](#public-interface)
- [Configuration](#configuration)
- [Behaviour and guarantees](#behaviour-and-guarantees)
- [Compatibility](#compatibility)
- [Security and resource limits](#security-and-resource-limits)
- [Limitations](#limitations)
- [Performance](#performance)
- [Migration](#migration)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Package relationships](#package-relationships)
- [NextRush ecosystem](#nextrush-ecosystem)
- [Architecture and decisions](#architecture-and-decisions)
- [Resources and support](#resources-and-support)
- [Maintainer and contact](#maintainer-and-contact)
- [License](#license)

</details>

---

## Overview

<!-- Explain the real problem and the job this package performs. Do not repeat the tagline. -->

{{PROBLEM_CONTEXT_PACKAGE_APPROACH_AND_USER_OUTCOME}}

## When to use it

**Use `{{NPM_PACKAGE_NAME}}` when:**

- {{CONCRETE_USE_CASE}}
- {{CONCRETE_USE_CASE}}

**Choose another approach when:**

- {{WHEN_THIS_PACKAGE_IS_NOT_THE_RIGHT_FIT_AND_WHY}}

<!-- Link to a real alternative only when one exists and is genuinely comparable. -->

## Capabilities

<!-- State what users can accomplish. Prefer outcomes over a list of internal modules. -->

- **{{CAPABILITY}}** — {{USER_ACTION_AND_RESULT}}
- **{{CAPABILITY}}** — {{USER_ACTION_AND_RESULT}}
- **{{CAPABILITY}}** — {{USER_ACTION_AND_RESULT}}

## Core concepts

<!-- Optional. Include only the mental model needed to use the public API correctly.
     Prefer 2–4 short concepts. A diagram is optional; do not force one into every README. -->

1. **{{CONCEPT}}** — {{PLAIN_LANGUAGE_EXPLANATION}}
2. **{{CONCEPT}}** — {{PLAIN_LANGUAGE_EXPLANATION}}
3. **{{CONCEPT}}** — {{PLAIN_LANGUAGE_EXPLANATION}}

<!-- Optional short diagram. Keep every line short enough for narrow screens. -->

```text
{{SHORT_VERTICAL_OR_COMPACT_FLOW_IF_IT_ADDS_VALUE}}
```

> **Key rule:** {{ONE_IMPORTANT_USAGE_RULE_OR_OMIT_THIS_CALLOUT}}

## Common tasks

<!--
  Task-focused examples, most common first. Include only real user workflows.
  Use a separate subsection per task. Keep each snippet focused and runnable in
  the context already established by Quick start, or state any extra setup.
-->

### {{COMMON_TASK_NAME}}

```{{EXAMPLE_LANGUAGE}}
{{REAL_TASK_EXAMPLE}}
```

{{SHORT_EXPLANATION_AND_RELEVANT_LINK_IF_NEEDED}}

### {{ANOTHER_COMMON_TASK}}

```{{EXAMPLE_LANGUAGE}}
{{REAL_TASK_EXAMPLE}}
```

{{SHORT_EXPLANATION}}

## Public interface

<!--
  Document the interface users actually interact with. For a library, this means
  supported exports and types. For a CLI/tooling package, document commands, flags,
  config files and exit behaviour instead. Derive everything from the public entry
  points, package exports and CLI implementation.
-->

| Export / command | Since | Purpose |
| --- | --- | --- |
| `{{PUBLIC_EXPORT_OR_COMMAND}}` | {{INTRODUCED_VERSION_OR_OMIT}} | {{SHORT_USER_FACING_DESCRIPTION}} |
| `{{PUBLIC_TYPE_OR_FLAG}}` | {{INTRODUCED_VERSION_OR_OMIT}} | {{WHAT_IT_REPRESENTS_OR_DOES}} |

### `{{IMPORTANT_PUBLIC_EXPORT_OR_COMMAND}}`

```{{INTERFACE_EXAMPLE_LANGUAGE}}
{{EXACT_PUBLIC_SIGNATURE_OR_MINIMAL_USAGE_SIGNATURE}}
```

- **Parameters:** {{IMPORTANT_PARAMETERS_AND_CONSTRAINTS}}
- **Returns:** {{RETURN_TYPE_AND_MEANING}}
- **Errors / exit codes:** {{DOCUMENTED_ERRORS_OR_EXIT_BEHAVIOUR_OR_OMIT}}

<!-- Repeat for important exports/commands only. For a large surface, link to generated API reference. -->

## Configuration

<!--
  Optional. If there is no user-facing configuration, say so briefly and remove
  the option definitions. For many options, group by purpose instead of using
  one wide table. Include defaults and constraints, not just TypeScript types.
-->

### `{{OPTION_OR_GROUP_NAME}}`

- **Type:** `{{VERIFIED_TYPE}}`
- **Default:** `{{VERIFIED_DEFAULT}}`
- **Required:** {{YES_OR_NO}}
- **Effect:** {{WHAT_CHANGES_WHEN_SET}}
- **Constraints:** {{VALID_VALUES_LIMITS_OR_OMIT}}
- **Security/resource impact:** {{ONLY_IF_RELEVANT}}

<!-- If configuration is exposed through environment variables or CLI flags, document
     their names, precedence, defaults and validation here or in a focused subsection. -->

## Behaviour and guarantees

<!--
  Conditional. Include observable contracts users need to rely on: execution
  order, lifecycle, cancellation, retries, idempotency, state scope, timeouts,
  error shape, ordering or consistency. Do not copy internal architecture here.
-->

- **{{OBSERVABLE_CONTRACT}}** — {{GUARANTEE_AND_ITS_BOUNDARY}}
- **{{OBSERVABLE_CONTRACT}}** — {{GUARANTEE_AND_ITS_BOUNDARY}}

## Compatibility

<!--
  Fill from package.json, exports, peerDependencies, CI/conformance and release
  policy. A framework may target several runtimes, but this package may not.
-->

- **NextRush versions:** {{VERIFIED_COMPATIBLE_RANGE}}
- **Node.js/tooling requirement:** {{ENGINE_RANGE_OR_NOT_APPLICABLE}}
- **Module format:** {{ESM_CJS_OR_DUAL}}
- **TypeScript:** {{SUPPORTED_TYPESCRIPT_RANGE_OR_NOT_APPLICABLE}}
- **Peer dependencies:** {{PEER_DEPENDENCIES_AND_VERSION_RANGES_OR_NONE}}
- **Optional dependencies:** {{OPTIONAL_DEPENDENCIES_AND_WHEN_NEEDED_OR_NONE}}
- **Import paths:** {{SUPPORTED_IMPORT_PATHS_AND_SUBPATH_EXPORTS}}

**Runtime support**

- **Supported:** {{RUNTIMES_OFFICIALLY_SUPPORTED_FOR_THIS_PACKAGE}}
- **Verified in CI:** {{RUNTIMES_AND_TEST_METHODS}}
- **Limitations:** {{KNOWN_RUNTIME_PLATFORM_LIMITATIONS_OR_NONE}}

**Integration requirements**

- **Adapters / companion packages:** {{REQUIRED_ADAPTERS_OR_COMPANION_PACKAGES}}

<!-- Do not equate Node.js engine requirements for development tooling with runtime support. -->

## Security and resource limits

<!-- CONDITIONAL. Include user-relevant safe-use rules, input validation expectations,
     payload/time/concurrency limits, secret handling, trust assumptions or defaults.
     Do not publish sensitive internal threat details. -->

- **Input and resource limits:** {{DOCUMENTED_LIMITS_AND_DEFAULTS}}
- **Trust assumptions:** {{WHAT_THE_CALLER_MUST_TRUST_OR_VALIDATE}}
- **Safe configuration:** {{SECURITY_SENSITIVE_DEFAULTS_AND_RECOMMENDATIONS}}
- **Sensitive data:** {{WHAT_IS_LOGGED_OR_EXPOSED_IF_RELEVANT}}

## Limitations

<!-- CONDITIONAL. Be explicit about known unsupported cases, platform restrictions,
     scale boundaries, missing features or intentional constraints users may hit. -->

- **{{LIMITATION}}** — {{WHAT_IS_NOT_SUPPORTED_AND_ANY_AVAILABLE_WORKAROUND}}

## Performance

<!-- CONDITIONAL. Include only when performance is relevant to package adoption.
     Numeric claims require reproducible evidence and comparable workload conditions. -->

{{WHAT_WAS_MEASURED_AND_WHAT_THE_RESULT_MEANS}}

- **Evidence:** {{PUBLIC_BENCHMARK_REPORT_OR_OMIT}}
- **Workload:** {{REQUESTS_DATASET_CONCURRENCY_AND_PROFILE}}
- **Environment:** {{RUNTIME_VERSION_OS_CPU_AND_RELEVANT_HARDWARE}}
- **Limits:** {{WHAT_THE_MEASUREMENT_DOES_NOT_PROVE}}

## Migration

<!-- CONDITIONAL. Include when replacing an earlier API, deprecating behaviour,
     or upgrading across a breaking release. Otherwise omit this section. -->

**Before**

```{{MIGRATION_EXAMPLE_LANGUAGE}}
{{OLD_USAGE}}
```

**After**

```{{MIGRATION_EXAMPLE_LANGUAGE}}
{{NEW_USAGE}}
```

See the [migration guide]({{VERIFIED_MIGRATION_GUIDE_URL}}) for the complete steps.

## Troubleshooting

<!-- CONDITIONAL. Include real recurring errors. Use symptom -> likely cause -> fix. -->

<details>
<summary><strong>{{REAL_ERROR_MESSAGE_OR_USER_SYMPTOM}}</strong></summary>

**Cause:** {{ROOT_CAUSE}}

**Fix:** {{ACTIONABLE_FIX}}

```{{EXAMPLE_LANGUAGE}}
{{CORRECTED_EXAMPLE_IF_USEFUL}}
```

</details>

## FAQ

<!-- CONDITIONAL. No fixed number of questions. Include only recurring, genuine questions. -->

### {{REAL_USER_QUESTION}}

{{DIRECT_ANSWER_WITH_LINK_IF_USEFUL}}

### {{ANOTHER_REAL_USER_QUESTION}}

{{DIRECT_ANSWER}}

## Package relationships

<!--
  Keep the relationship types distinct. "Depends on" must reflect actual package
  dependencies/peer dependencies, not merely a package commonly used alongside it.
  Omit empty groups. The full ecosystem map belongs on the NextRush website.
-->

**Depends on**

- [`{{DEPENDENCY_PACKAGE_NAME}}`]({{VERIFIED_PACKAGE_OR_REFERENCE_URL}}) — {{WHY_IT_IS_REQUIRED}}

**Often used with**

- [`{{COMPANION_PACKAGE_NAME}}`]({{VERIFIED_PACKAGE_OR_REFERENCE_URL}}) — {{WHEN_THE_INTEGRATION_IS_USEFUL}}

**Common next step**

- [`{{NEXT_PACKAGE_NAME}}`]({{VERIFIED_PACKAGE_OR_REFERENCE_URL}}) — {{WHAT_THE_USER_CAN_DO_NEXT}}

**Alternative**

- [`{{ALTERNATIVE_PACKAGE_NAME}}`]({{VERIFIED_PACKAGE_OR_REFERENCE_URL}}) — {{WHEN_TO_PREFER_IT}}

## NextRush ecosystem

<!-- Keep this navigation block consistent across public NextRush package READMEs. -->

Explore the framework and the wider package ecosystem:

- **[NextRush website](https://nextrush.dev/)** — framework overview and project entry point.
- **[Documentation](https://nextrush.dev/docs)** — getting started, concepts and task-focused guides.
- **[Package catalogue](https://nextrush.dev/packages)** — browse the published packages.
- **[API reference](https://nextrush.dev/docs/reference)** — package APIs, types and configuration.
- **[Benchmarks](https://nextrush.dev/docs/getting-started/benchmarking)** — methodology and measured results.
- **[Engineering notes and releases](https://nextrush.dev/blog)** — design decisions and project updates.
- **[GitHub repository](https://github.com/0xTanzim/nextrush)** — source code, issues and contributions.

## Architecture and decisions

For internal module boundaries, lifecycle, state ownership, invariants, design trade-offs and deeper diagrams, see **[the package architecture document]({{ABSOLUTE_ARCHITECTURE_DOCUMENT_URL}})**.

- **Relevant RFCs:** {{LINK_ONLY_RFCS_THAT_EXPLAIN_CURRENT_PUBLIC_BEHAVIOUR_OR_OMIT}}
- **Relevant ADRs:** {{LINK_ONLY_ADRS_THAT_EXPLAIN_CURRENT_PUBLIC_CONTRACTS_OR_OMIT}}

<!-- Link only existing, relevant records. Do not list every historical RFC/ADR. -->

## Resources and support

- **Changelog:** {{ABSOLUTE_CHANGELOG_URL}}
- **Examples:** {{VERIFIED_EXAMPLES_URL_OR_OMIT}}
- **Migration guide:** {{VERIFIED_MIGRATION_URL_OR_OMIT}}
- **Report a bug:** [GitHub Issues](https://github.com/0xTanzim/nextrush/issues) <!-- Use a package-specific tracker if one exists. -->
- **Security reporting:** {{PRIVATE_SECURITY_REPORTING_URL_OR_OMIT}}
- **Contributing:** [Contribution guide](https://github.com/0xTanzim/nextrush/blob/main/CONTRIBUTING.md)

For a technical bug, include the package version, runtime and version, operating system (when relevant), and a minimal reproduction. Use the security reporting channel for vulnerabilities rather than posting exploit details in a public issue.

## Maintainer and contact

Maintained by **[Tanzim Hossain](https://0xtanzim.dev/)**.

- **Website:** [0xtanzim.dev](https://0xtanzim.dev/)
- **Contact:** [Contact page](https://www.0xtanzim.dev/contact)
- **Email:** [tanzimhossain2@gmail.com](mailto:tanzimhossain2@gmail.com)
- **GitHub:** [@0xTanzim](https://github.com/0xTanzim)
- **LinkedIn:** [linkedin.com/in/0xtanzim](https://www.linkedin.com/in/0xtanzim)
- **X:** [@0xtanzim](https://x.com/0xtanzim)
- **Medium:** [@0xTanzim](https://medium.com/@0xTanzim)

For package bugs and technical support, use the issue tracker so the report and resolution remain searchable. Use the contact page or email for collaboration, project enquiries and other direct communication.

## License

{{LICENSE_NAME}} — see [LICENSE]({{ABSOLUTE_LICENSE_FILE_URL}}).

<!--
PUBLISHING CHECKLIST
  [ ] Exact npm package name used everywhere; no assumed @nextrush/ prefix.
  [ ] First screen identifies the package and links to NextRush, docs and packages.
  [ ] Install command matches dependency/devDependency/peerDependency intent.
  [ ] Quick start uses real exports and has all required setup.
  [ ] Public API matches package exports; no internal-only exports are advertised.
  [ ] Support status, version constraints, peer dependencies and runtime claims verified.
  [ ] Manifest, CI, compatibility matrix, website and RFC/ADR have no unresolved
      contradictions about the claims made here (or the conflict is disclosed).
  [ ] Supported runtimes and CI-tested runtimes are not conflated.
  [ ] Security, limits, performance and compatibility claims have evidence or clear scope.
  [ ] Package relationships match manifests or verified integration behaviour.
  [ ] TOC anchors match the final headings; omitted sections have no TOC entries.
  [ ] No wide tables, long unbroken lines, raw Mermaid or layout-dependent HTML.
  [ ] All URLs resolve; all relative links are confirmed in the published tarball.
  [ ] Maintainer links and contact details are current and intentionally public.
  [ ] Every placeholder and HTML comment removed from the published README.
  [ ] README rendered and checked at narrow and wide widths; npm pack inspected.
-->
