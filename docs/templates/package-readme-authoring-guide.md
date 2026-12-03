# NextRush Package README — Authoring Guide vNext

> The rules behind [`package-readme.template.md`](./package-readme.template.md). The template is the document skeleton; this guide explains how to investigate, write, review and publish it.

**Document status:** Draft for review  
**Applies to:** Public READMEs shipped with publishable NextRush npm packages  
**Primary audience:** Package maintainers, contributors and AI coding agents

---

## 1. Purpose and scope

A package README is the public product page for one published package. It helps a developer decide whether the package fits their problem, install it, get a working result, understand its supported public interface and find help when something goes wrong.

It is not the place to reproduce the complete internal engineering design. Keep the responsibilities separate:

| Document or surface | Primary job | Typical information |
|---|---|---|
| Package `README.md` | Help package users adopt and use the package | Purpose, install, runnable example, public interface, compatibility, limits, support links |
| Package `ARCHITECTURE.md` | Help maintainers and engineering agents understand the implementation | Module boundaries, lifecycle, ownership, invariants, internal data flow, performance design, failure handling |
| NextRush website documentation | Teach framework-wide concepts and end-to-end workflows | Getting started, concepts, guides, tutorials and cross-package workflows |
| API reference | Provide detailed reference material for public APIs | Exports, types, parameters, options, return values and errors |
| RFCs and ADRs | Preserve proposals and accepted engineering decisions | Motivation, alternatives, trade-offs, decision, consequences and history |
| Changelog and migration guide | Explain release-to-release changes | New behaviour, deprecations, breaking changes and upgrade steps |

A README may link to these sources, but should not copy large sections from them. Include enough information for a package user to succeed without forcing them to read internal architecture documents.

### 1.1 Publishing target

The README is published as `README.md` at the root of the individual npm package. In a monorepo, the source file may live under `packages/<package-path>/README.md`; verify that the packaging and publish configuration includes the intended file.

Treat the rendered npm package page as the final user experience. A repository Markdown preview is useful, but it does not prove that the published package includes the right file or that every link resolves from npm.

### 1.2 Audience and writing voice

Write for a developer who may not know NextRush internals. Explain what the package helps them do before explaining how it is implemented.

- Use direct, specific language and concrete outcomes.
- Explain a necessary technical term the first time it appears.
- Prefer real names and examples over abstract placeholders in the finished README.
- Avoid marketing claims such as "best", "fastest", "zero-cost" or "production-ready" unless they have a precise, supportable meaning and evidence.
- Do not assume the reader uses a particular runtime, package manager or editor unless the package requires it.

---

## 2. Source of truth and evidence

A public README makes factual claims. Every important claim must be supported by an appropriate source. Do not infer a guarantee from an implementation detail, a similar package or an old README.

### 2.1 Inspect the evidence relevant to the claim

| README information | Evidence to inspect |
|---|---|
| Exact package name, version, description and licence | The package's `package.json`, release metadata and published npm metadata |
| Installation command | Actual npm package name, package manager conventions, dependency type and package purpose |
| Public exports and subpaths | `exports`, public entry points, declaration files and published package contents |
| Public API and types | Public entry points, exported declarations, tests and API-reference source |
| Quick Start and task examples | Current implementation, tests, maintained examples and required companion packages |
| Defaults and configuration | Runtime implementation, validated configuration schema, types and tests |
| Peer and optional dependencies | `peerDependencies`, `optionalDependencies`, relevant install logic and integration tests |
| Runtime/platform compatibility | Package engine constraints, runtime-specific code, compatibility policy and conformance tests |
| CI-tested environments | Current CI workflow and the actual test matrix/results |
| API support tier and release status | Canonical support policy, approved release information and applicable ADRs |
| Maintenance status | Maintainer-approved project status; do not infer it from recent commits alone |
| Performance claims | Reproducible benchmark results, workload, runtime, operating system and hardware |
| Security behaviour and limits | Publicly documented behaviour, tests, security policy and approved safe-use guidance |
| Package relationships | Actual dependencies, peer dependencies or verified integration examples |
| Version introduction and migration | Changelog, release tags, migration notes and relevant decisions |
| NextRush website and contact links | Current official website routes and maintainer-approved public profiles |

Inspect only the sources relevant to the package. Do not create an enormous inventory of unrelated files.

### 2.2 Distinguish four different states

These statements are not interchangeable:

1. **Implemented:** the behaviour exists in the current code.
2. **Tested:** a test or CI job exercises the behaviour in a stated environment.
3. **Supported:** the project explicitly commits to supporting the behaviour or environment.
4. **Guaranteed:** the behaviour is part of a documented public contract users may rely on.

For example, a runtime passing one CI job does not automatically mean that runtime is officially supported. A function existing in source does not automatically make it part of the supported public API.

Use wording that matches the evidence. State the tested environment where useful. Do not convert an implementation observation into a support promise.

### 2.3 Handle conflicting sources safely

Package metadata, source code, tests, CI, the compatibility matrix, website documentation and RFC/ADR records can disagree. Do not silently choose whichever source looks newest or easiest to use.

When an important conflict is found:

1. Record the exact conflicting statements and their locations.
2. Identify the user-facing claim affected by the conflict.
3. Avoid publishing the disputed guarantee or version claim.
4. Ask the responsible maintainer or follow the project's documented decision process.
5. Update the appropriate canonical policy or decision record when a project-level decision is made.
6. Align the README after the conflict is resolved.

The source code describes observed implementation; policies and approved decisions describe intended support and contracts. Neither should be treated as a universal replacement for the other.

### 2.4 Keep an internal evidence map while authoring

For substantial changes, maintain a temporary evidence map in the working notes or agent report. It does not normally belong in the published README.

| Claim being written | Evidence | Status |
|---|---|---|
| Claim being written | Supporting file, test, policy or release record | Verified / unresolved |

Keep the map small and focused on claims that could mislead a package user: public API, compatibility, defaults, security, performance, limits and migration.

---

## 3. Package classification and documentation depth

NextRush uses documentation depth profiles to prevent both under-documentation of foundational packages and unnecessary documentation for small packages.

**The Tier 1 / Tier 2 / Tier 3 assignment must come from the repository's canonical documentation policy.** This guide does not create a second package list or independently assign packages to tiers. Consult the applicable documentation policy before authoring; if the policy is missing, unclear or conflicts with current package structure, report that instead of inventing an assignment.

### 3.1 What the profiles mean

| Profile | Expected depth | Authoring approach |
|---|---|---|
| **Tier 1** | Full user-facing explanation for foundational or broad-surface packages | Explain the package's problem, core concepts, important workflows, public interface, configuration, observable behaviour and relevant operational concerns. Add navigation when it helps. |
| **Tier 2** | Focused documentation for packages with a narrower job | Explain the package purpose, installation, golden path, common tasks, public interface and compatibility. Include only the concepts and optional sections users need. |
| **Tier 3** | Lean documentation for focused adapters, tooling or small-surface packages | State the purpose, installation or invocation, one working example, actual public interface, compatibility and useful links. Do not add sections merely to imitate a larger package. |

These descriptions guide depth; they do not replace the canonical assignment rules.

### 3.2 Documentation depth is not package status

Do not confuse a documentation profile with these separate classifications:

| Classification | Question it answers |
|---|---|
| Documentation depth | How much explanation does this README need? |
| API support tier | What level of stability/support applies to the public API? |
| Release status | Is the current release stable, beta, experimental or another approved state? |
| Maintenance status | Is the package actively maintained, security-only, LTS, deprecated or another approved state? |

Use the exact terminology and values defined by the relevant NextRush policies. Do not invent new labels in individual READMEs.

### 3.3 How to shorten a README

Shorten by removing irrelevant information, not by deleting useful explanations at random.

- Remove optional sections that have no user value for the package.
- Keep mandatory shared identity, install, Quick Start, compatibility and navigation content as required by the template and policy.
- Replace repeated framework explanations with links to the official documentation.
- Link to a complete API reference when the public surface is too large to explain well in the README.
- Do not leave empty headings, placeholder text or "Not applicable" sections in the published README unless the template explicitly requires a visible statement.

---

## 4. Standard README structure

The companion template defines the concrete heading sequence. Keep this guide aligned with that file. If a heading or section is deliberately changed in the template, update this section and the checklist in the same change.

### 4.1 Shared opening

The opening is deliberately compact and consistent across the NextRush ecosystem:

1. NextRush package-documentation identity line.
2. Exact full npm package name as the H1.
3. One-sentence user-facing description.
4. Short NextRush positioning statement and primary ecosystem links.
5. A small set of accurate badges.
6. Compact package facts: role, release status, API support tier, meta-package inclusion, maintenance, runtime and key requirements.
7. Installation command.
8. Quick Start example.
9. Optional table of contents when it provides real navigation value.

The first screen should help a developer answer:

- What package is this and what does it help me do?
- Is it part of the NextRush ecosystem, and where can I learn more?
- Which command installs or invokes it?
- Where is the smallest working example?
- What important support or requirement information should affect my decision?

Do not force a fixed number of lines or assume every screen has the same height. Keep the opening concise and test it in the actual rendered page.

### 4.2 Exact section map

The current vNext template uses this order. Optional sections are removed when they do not help the package user. The table of contents, when present, must match the final headings.

| Order | Template section | Purpose | Applicability |
|---:|---|---|---|
| 1 | NextRush identity line and package title | Establish ecosystem and exact package identity | Required |
| 2 | Tagline | State the package's primary user benefit | Required |
| 3 | NextRush positioning and primary links | Orient the reader in the wider project | Shared opening |
| 4 | Badges | Provide useful, verifiable package signals | Optional badges; keep the row compact |
| 5 | Package facts | Summarise role, statuses, inclusion and requirements | Required, concise |
| 6 | Install | Show the correct installation or invocation command | Required; command varies by package type |
| 7 | Other package managers | Show alternatives to the primary command | Optional |
| 8 | Meta-package note | Explain whether `nextrush` already includes the package | Conditional |
| 9 | Quick start | Give the smallest complete working example | Required |
| 10 | On this page | Provide navigation for a long README | Optional |
| 11 | Overview | Explain the problem, package approach and user outcome | Required |
| 12 | When to use it | Help readers choose the package honestly | Required where meaningful; adapt to focused tooling packages |
| 13 | Capabilities | Describe what users can accomplish | Required |
| 14 | Core concepts | Explain the minimum mental model needed for correct use | Optional |
| 15 | Common tasks | Show real workflows beyond the golden path | Optional; include only genuine tasks |
| 16 | Public interface | Document supported exports, commands, flags or types | Required; shape depends on package type |
| 17 | Configuration | Explain user-facing options, defaults and constraints | Conditional; state briefly when none exists if useful |
| 18 | Behaviour and guarantees | Explain important externally observable contracts | Conditional |
| 19 | Compatibility | Explain versions, engines, module format, peers and runtimes | Required |
| 20 | Security and resource limits | Explain user-relevant safe-use rules and limits | Conditional |
| 21 | Limitations | Explain important unsupported cases or boundaries | Conditional |
| 22 | Performance | Present measured results when adoption depends on performance | Conditional |
| 23 | Migration | Explain an upgrade path for a relevant breaking change | Conditional |
| 24 | Troubleshooting | Resolve real recurring symptoms and errors | Conditional |
| 25 | FAQ | Answer genuine recurring questions | Conditional; no fixed question count |
| 26 | Package relationships | Distinguish dependencies, integrations, next steps and alternatives | Shared section; omit empty groups |
| 27 | NextRush ecosystem | Link to the wider platform and learning resources | Shared navigation |
| 28 | Architecture and decisions | Link to internal architecture and relevant RFC/ADR records | Shared navigation; include only relevant records |
| 29 | Resources and support | Link to changelog, examples, issues, security and contribution resources | Shared closing section |
| 30 | Maintainer and contact | Identify the responsible maintainer and approved public channels | Shared closing section; adapt to actual ownership |
| 31 | License | State the actual package licence and link to its licence file | Required |

### 4.3 The header is not a marketing banner

The header should be recognisable across packages but should not overpower the package information.

- Use the exact full npm package name. Do not assume every package is scoped as `@nextrush/*`; the ecosystem may also include names such as `nextrush` or `create-nextrush`.
- Write one specific sentence describing the package's job and user benefit.
- Keep NextRush positioning wording consistent with the approved project description.
- Link to the official website, documentation, package catalogue and source repository using verified URLs.
- Use a small badge set. Usually the npm version and licence are enough; add types, CI, downloads or bundle-size badges only when they work and add useful information.
- Never display a badge whose target is a different package, a stale workflow or an unverified measurement.

The short links near the top provide immediate orientation. The full NextRush ecosystem section near the end provides deeper destinations; do not keep adding more links to both locations without a clear user need.

### 4.4 Package facts: keep the meanings separate

The compact facts block is not a replacement for the detailed Compatibility section. It is a scan-friendly summary.

- **Role:** the package's job in the ecosystem, not its support status.
- **Release status:** the approved state of the current release.
- **API support tier:** the support classification of its public API, using the canonical policy's exact terms.
- **Included in `nextrush`:** whether the meta-package actually installs/re-exports the package and what is exposed.
- **Maintenance:** the approved maintenance state, not an inference from commit activity.
- **Runtime:** a concise, verified summary; the Compatibility section holds details.
- **Requirements:** only the engine, platform or tool requirements that materially affect adoption.

If a fact cannot be verified, do not guess. Resolve it or omit it only where the template and policy allow omission. Do not label an experimental package "production-ready" as a marketing shortcut.

---

## 5. Content authoring standards

### 5.1 Tagline and overview

The tagline should tell the reader what the package does and who benefits. The Overview should add context rather than restate the tagline.

A useful Overview usually explains:

1. The user's problem or task.
2. Why the package exists or what difficult work it handles.
3. The outcome a developer can expect when using it.

Avoid long origin stories, internal implementation tours and generic claims that could describe any package.

### 5.2 Install

The installation command must match the actual package type and distribution model.

- Use the exact npm package name from the package manifest and registry.
- Use `npm install` for a normal installable library when that is the correct command.
- For a CLI, scaffolder or package generator, show the correct invocation pattern; do not blindly use `npm install` if users are meant to run a command such as `npm create`, `npx` or another supported entry point.
- Distinguish runtime dependencies, development dependencies and peer dependencies when explaining manual setup.
- Show alternate package managers only when the package and project support them.
- Explain required companion packages, runtime adapters or peer installations before the example that uses them.
- Do not hide a required dependency inside a collapsed section.

If a package is included in `nextrush`, explain whether users should install the meta-package, the individual package or either option for a specific reason. Verify the actual re-export and dependency relationship.

### 5.3 Quick Start: the golden path

The Quick Start is the most important code example in the README. A developer should be able to copy it into a correctly configured project and make it work.

It must:

- Use imports, exports, types, options and methods that exist in the published public interface.
- Include all setup necessary for the example to run.
- Name required companion packages, adapters, runtime setup and environment variables.
- Use realistic values and a useful outcome.
- Avoid ellipses, `TODO`, pseudo-code, fictional helpers and hidden setup.
- Avoid depending on an internal file path that consumers cannot import.
- Avoid output that is claimed but not produced by the code.
- Explain the result in one or two short sentences.

Run or otherwise verify the example against the package's supported development workflow. Use the repository's actual scripts and package manager; do not invent a test command. If the example requires external services or secrets, provide a safe, explicit setup path and do not publish credentials.

Exactly one example should be the primary golden path. Other examples are welcome in Common Tasks, but each should demonstrate a different real user task rather than repeat the same example with renamed variables.

### 5.4 When to use it

Help the reader decide whether this package is the right tool.

- State the situations where it is a good fit.
- Be honest about cases where another package or approach is more suitable.
- Link to an alternative only when it exists and is genuinely comparable.
- Do not invent competitors or imply an alternative is supported by NextRush when it is not.

For a small CLI or tooling package, translate this into the equivalent decision: when should a developer use this tool, and when is it unnecessary?

### 5.5 Capabilities and core concepts

Capabilities describe user outcomes, not internal module names. Prefer "Validate request payloads against a schema" over a list of source files or classes.

Core concepts are optional. Include them when a developer needs a mental model to use the package correctly—for example, a lifecycle, registration model, request context or ownership rule.

- Use a small number of plain-language concepts.
- Explain only concepts that affect public usage.
- Add a short text diagram only when it improves understanding.
- Keep diagram lines short and readable at narrow widths.
- Do not repeat the complete architecture diagram or module map from `ARCHITECTURE.md`.

### 5.6 Common tasks

Put the most common task first. Use a subsection for each meaningful workflow.

Each task should state what it accomplishes, show the smallest useful code and mention any extra setup not already covered by Quick Start. A task example may rely on the Quick Start's established setup, but that dependency must be clear.

Move long tutorials to the official documentation and link to them. Do not turn the README into a full book or duplicate a guide that already exists.

### 5.7 Public interface

Document what package users are supported in calling or invoking. The term "public interface" covers more than a TypeScript export table.

| Package shape | Public interface to document |
|---|---|
| Library | Supported exports, subpath exports, public types and important signatures |
| Middleware / extension | Registration API, options, hooks, order requirements and exposed types |
| CLI / tooling | Commands, subcommands, flags, arguments, configuration files and exit behaviour |
| Scaffolder / generator | Invocation, prompts, options, generated output and supported templates |
| Adapter | Public adapter factory, options, required host/runtime and observable compatibility |

Rules:

- Derive the surface from public entry points, `exports`, declarations, CLI implementation and the package support policy.
- Do not advertise internal implementation exports or deep imports unless they are explicitly supported.
- Include a `Since` value only when the introduction version is verified from release history. Otherwise do not invent one.
- Keep the summary compact. Explain important signatures or commands below it.
- Describe parameters, return values, error types or exit codes where users need them.
- Link to generated API documentation when the public surface is too large for the README.

### 5.8 Configuration

Explain configuration by purpose, not as a raw dump of a type definition.

For each important option, document:

- Exact name and verified type.
- Actual default.
- Whether it is required.
- What changes when it is set.
- Valid values, limits and precedence rules.
- Security or resource impact when relevant.

For environment variables and CLI flags, explain precedence and how invalid values are handled. Group large option sets by task or concern. Avoid a wide table with many columns; use concise option definitions when that is easier to read.

If there is no user-facing configuration, a short sentence is enough. Do not create an empty section or fabricate configuration options.

### 5.9 Behaviour and guarantees

Include this section when users need to rely on an observable contract that is not obvious from the Quick Start or API reference.

Examples include execution order, lifecycle, cancellation, retry behaviour, idempotency, state scope, timeouts, ordering, consistency and public error shape.

State the guarantee and its boundary. Avoid absolute words such as "always" or "never" unless the contract genuinely supports them. Internal locking, module ownership and implementation sequencing normally belong in `ARCHITECTURE.md` unless they affect public usage.

### 5.10 Compatibility

Compatibility must be package-specific. A framework may target multiple runtimes, but an individual package can have narrower support.

Check and document the applicable items:

- Compatible NextRush versions.
- Node.js or other engine/tool requirements.
- Module format (ESM, CommonJS or dual) where relevant.
- Supported TypeScript range when it is a real consumer constraint.
- Peer dependencies and version ranges.
- Optional dependencies and what feature requires them.
- Supported package import paths and exported subpaths.
- Officially supported runtimes.
- Runtimes and versions actually tested in CI/conformance.
- Required adapters and known runtime/platform limitations.

Do not confuse a development engine requirement with the runtime where the package executes. Do not list a runtime as officially supported only because it can be made to run locally.

Use a compact list for a small compatibility surface. Use a table or matrix only when several versions, runtimes or adapters need comparison and the result remains readable on mobile.

### 5.11 Security and resource limits

This section is conditional. Include information package users need to configure or use the package safely, such as input limits, payload limits, timeouts, concurrency bounds, secret handling, trust assumptions and security-sensitive defaults.

- Describe safe usage and public configuration.
- State a limit only when it is real, current and meaningful to users.
- Explain whether a value is a default, a hard maximum or a configurable recommendation.
- Do not expose private vulnerability details, exploitable internal paths or sensitive threat-model information.
- Link to the approved security reporting policy for vulnerability reports.

Internal threat modelling and implementation-specific mitigations belong in the appropriate engineering/security documentation, not the public package README.

### 5.12 Limitations

Use this section for meaningful unsupported cases, scale boundaries, platform restrictions, missing capabilities or intentional constraints that could affect a user's decision.

A useful limitation is specific and actionable. When possible, explain a workaround or link to a suitable alternative. Do not fill this section with generic disclaimers.

### 5.13 Performance

Performance is conditional. Include it when performance is relevant to package adoption or when there is meaningful evidence users need to evaluate.

A numeric claim should include or link to:

- The benchmark report or reproducible command.
- The measured workload, including relevant request/data size and concurrency.
- Runtime and version.
- Operating system and relevant hardware.
- Baseline and comparison conditions, when a comparison is made.
- Important limitations and what the measurement does not prove.

Do not say "fastest", "zero overhead" or "low allocation" without a defined workload and evidence. Do not copy a benchmark result from another package. Design-level complexity may be explained as a design characteristic, but it must not be presented as a measured performance result.

### 5.14 Migration

Include this section when a package release changes an existing public API or behaviour in a way users need to migrate.

Show a focused before/after example, explain any configuration or data migration, and link to the complete migration guide when one exists. State the affected version range precisely. Do not promise a deprecation window or compatibility shim unless the project has approved and implemented it.

### 5.15 Troubleshooting

Include recurring, real problems—not hypothetical errors created to make the README look complete.

Use a consistent pattern:

1. Symptom or exact error message.
2. Likely cause.
3. Concrete fix.
4. Minimal corrected example if it adds value.

Keep the normal happy path visible. Collapsible details are suitable for secondary troubleshooting entries, but do not hide critical setup or security warnings.

### 5.16 FAQ

There is no required question count. Add only questions that users genuinely ask or are likely to ask because the package's behaviour is not obvious.

Answer directly. Link to an existing guide for a longer explanation. Do not repeat the same information already explained in Compatibility, Configuration or Troubleshooting just to increase the number of entries.

### 5.17 Package relationships

Keep these relationships separate:

- **Depends on:** a real package dependency needed by this package. Verify the manifest and dependency role.
- **Often used with:** a useful integration or common companion. This does not necessarily mean a dependency.
- **Common next step:** a logical follow-on task or package a user may explore.
- **Alternative:** a genuinely comparable option and the situation where it is preferable.

Never call a recommended companion a dependency. Do not infer a relationship from package naming alone. Omit empty groups. The complete ecosystem graph belongs on the NextRush website.

### 5.18 NextRush ecosystem

Use the shared official navigation in the template as the starting point. Verify each destination before publishing.

The navigation should help users reach the NextRush website, documentation, package catalogue, API reference, benchmarks, engineering/release updates and source repository. If the platform's routes change, update the template and guide together.

Do not add an unverified Discord, forum, chat room, community server or support channel. Do not use the ecosystem block to promote unrelated personal links; maintainer identity has its own section.

### 5.19 Architecture and decisions

Link to the package's architecture document when it exists and is available to readers. Explain that it covers internal design rather than public usage.

Link only to RFCs and ADRs that help explain the current public contract or an important design choice. Do not list every historical proposal. Verify that each linked record exists and has not been superseded in a way that makes the link misleading.

Use absolute, stable links when a relative link may not resolve from the npm page. The target must be readable by the intended audience.

### 5.20 Resources and support

Include only resources that exist and are maintained: changelog, examples, migration guide, issue tracker, security reporting and contribution guide.

- Use the package-specific issue tracker if one exists; otherwise use the official repository issue tracker.
- Ask users to include package version, runtime/version, operating system when relevant and a minimal reproduction in bug reports.
- Direct vulnerability reports to the approved private security channel rather than asking users to post exploit details publicly.
- Do not label an issue tracker as real-time technical support unless the project actually provides that service.
- Keep documentation and migration links pointed at the correct version or current page.

### 5.21 Maintainer and contact

The template includes the current NextRush maintainer's public identity and contact links. Keep them only where they accurately represent the package's maintenance ownership.

- Verify the maintainer name and every profile URL.
- Use direct profile links instead of manually typing handles that may be misspelled or stale.
- Include an email only when it is intentionally public and approved for package documentation.
- If a package is maintained by an organisation or team, identify the actual responsible maintainer/team and use its approved contact route.
- Do not publish private phone numbers, personal addresses or other private contact details.
- Direct technical bugs to the issue tracker; reserve email/contact for collaboration and other direct enquiries.

The portfolio can act as a central profile directory, but it does not replace the package's issue tracker or security reporting channel.

### 5.22 License

Use the actual package licence and the correct copyright attribution. Verify the package's licence metadata and the licence file included in the published artifact.

Do not assume every package uses the same licence or copyright holder. Link to the licence file using a URL that is confirmed to work from the published npm page.

---

## 6. Visual and responsive design system

The goal is a consistent NextRush look with package-specific content. Consistency does not mean forcing every README to contain the same number of sections, bullets or examples.

### 6.1 Visual hierarchy

- Use one H1 for the exact package name.
- Use H2 for the main sections in the template.
- Use H3 for a task, export, option group or troubleshooting entry within a section.
- Do not skip heading levels just to change text size.
- Keep paragraphs focused; split a paragraph when it starts carrying multiple unrelated ideas.
- Use horizontal rules sparingly to separate major reading phases, not between every section.
- Use bold text for labels and important terms, not to make whole paragraphs visually heavy.

### 6.2 First-screen density

The first screen is a decision and action area, not a full package specification.

- Keep the tagline to one sentence.
- Keep the ecosystem link row short.
- Use only a few badges.
- Keep package facts to the adoption-critical information.
- Put the primary install/invocation command before long explanations.
- Put the Quick Start near the top and make it complete.
- Do not place a large table of contents or long capability list before installation.

The exact amount visible depends on device and renderer. Judge the result by previewing it, not by counting lines in the source file.

### 6.3 Responsive tables

Tables are useful for compact comparisons, but wide tables often become difficult to read on phones.

Use a table when:

- There are few columns.
- Each cell is short.
- Comparing rows side by side is genuinely useful.

Prefer grouped definitions, short lists or subsections when:

- API signatures are long.
- Configuration values have several explanatory fields.
- Descriptions contain multiple sentences.
- The table needs many columns such as type, required, default, security and description.

Do not place a long command, URL, generic TypeScript type or paragraph inside a narrow table cell. Check tables at narrow widths after rendering.

### 6.4 Code blocks and long lines

- Always label fenced code blocks with the correct language when known.
- Keep examples focused on one task.
- Wrap prose explanations around code rather than putting long comments inside code.
- Avoid extremely long one-line signatures, URLs or encoded values when a readable multi-line form is possible.
- Do not insert manual spaces to align code or ASCII diagrams; proportional fonts and narrow screens can break the layout.
- Use `<details>` only for secondary examples or long supplementary content.

### 6.5 Diagrams and images

A README does not need a diagram by default. Use a short fenced text diagram only when it explains a user-facing concept better than a list or a sentence.

- Prefer short, top-to-bottom flows.
- Avoid large fixed-width diagrams and long lines.
- Put detailed Mermaid, component, sequence and lifecycle diagrams in `ARCHITECTURE.md` or the website documentation.
- Use images only when they communicate something text or code cannot.
- Use stable absolute HTTPS image URLs and meaningful alt text.
- Confirm image dimensions, readability, ownership/permission and long-term availability.
- Do not add decorative screenshots, banners or logos that push installation and Quick Start too far down.

### 6.6 Badges

Badges are compact trust signals, not decoration.

- Prefer npm version and licence when useful.
- Add CI, TypeScript types, downloads or bundle size only when the destination is correct and the signal is meaningful.
- Avoid multiple badges that communicate the same thing.
- Verify that the badge refers to the exact package and correct repository/workflow.
- Do not display a badge for a claim that is not true for the current release.

### 6.7 Callouts

Use portable blockquote callouts only when they genuinely help a reader notice important information. The template uses the familiar NOTE, TIP, IMPORTANT, WARNING and CAUTION forms.

| Type | Appropriate use |
|---|---|
| NOTE | Helpful context or clarification |
| TIP | A recommended practice or useful shortcut |
| IMPORTANT | A contract, prerequisite or behaviour users must know |
| WARNING | A common mistake that can cause failure or unexpected behaviour |
| CAUTION | A material security, data-loss or operational risk |

Do not turn ordinary paragraphs into callouts. A page full of alerts loses hierarchy. Confirm how the selected renderer displays the callout; do not rely on GitHub-specific visual styling as the only way important text is communicated.

### 6.8 Whitespace and reading rhythm

Vary the presentation only when the content naturally calls for it. A short section may be a paragraph; another may be a list, code example, compact table or callout. Do not force a diagram or table merely to create visual variety.

Use spacing to separate concepts. Avoid giant walls of text, but also avoid a heading for every two sentences.

---

## 7. Markdown, links and npm rendering

### 7.1 Use portable Markdown

Prefer standard Markdown and conservative HTML that is known to work in the target npm renderer. Do not rely on custom CSS, JavaScript, scripts, iframes, interactive widgets or layout hacks.

The project's rendering compatibility should be verified against current npm output. Do not copy an old compatibility table as an eternal guarantee; renderer behaviour can change.

### 7.2 `<details>` and collapsible content

Use collapsible content for secondary examples, optional package-manager commands, long troubleshooting entries or supplementary details.

Never hide:

- The primary installation or invocation command.
- Setup required to make the Quick Start work.
- A compatibility restriction that could make installation fail.
- A critical security warning or destructive-operation warning.
- A required migration step for a breaking change.

The page must remain understandable when a reader does not open any collapsed section.

### 7.3 Links and anchors

Every link must have a clear purpose and a valid destination.

- Use absolute HTTPS URLs for external websites, badges and images.
- Use the exact published package name in npm URLs.
- Encode package names for URL paths when required by the badge or URL provider.
- Do not assume `./ARCHITECTURE.md`, `./LICENSE` or another relative path resolves correctly from npm. Confirm the actual published page behaviour.
- Only use relative links to files that are included in the published tarball and whose links work from npm's rendered page.
- For repository links, use the actual repository path and correct monorepo directory.
- Avoid links to draft branches, temporary previews, private files or moved pages.

For a table of contents, derive the anchors from the final headings using the target renderer's heading-slug rules. Recheck after heading changes. Remove TOC entries for sections that were omitted. Do not hand-maintain links to headings that no longer exist.

### 7.4 Images and external assets

Use an image only when it improves understanding or product recognition. Verify that it is publicly accessible without authentication and has a stable URL. Avoid linking to an asset that exists only on a developer's machine or an uncommitted branch.

If the image is a logo or screenshot, make sure the project has the right to publish it. Supply descriptive alt text. Do not use an image as the only place where important instructions or compatibility details appear.

### 7.5 Verify the rendered result

Preview the README in an npm-compatible renderer and inspect both narrow and wide layouts. Check headings, lists, callouts, code fences, collapsible sections, tables, images, badges and all navigation links.

A Markdown linter can catch syntax problems, but it cannot prove the npm page looks correct. Use both automated checks and a visual review.

---

## 8. NextRush ecosystem, maintainer and support rules

The NextRush links in the template provide a shared navigation system across package READMEs. Maintain consistency, but verify destinations when the template changes.

### 8.1 Official platform destinations

Use the canonical URLs currently defined by the template for the NextRush website, documentation, package catalogue, API reference, benchmarks, engineering/release updates and GitHub source repository. If a route changes, verify the replacement and update the shared template and this guide together.

Do not invent a route based on a page title. Open and verify the target URL before publishing it.

### 8.2 Support channels

Only list channels that currently exist and are intended for the relevant kind of request.

- Package usage bugs: package-specific issue tracker or official repository issues.
- Vulnerabilities: approved private security reporting route.
- Contributions: current contribution guide.
- Collaboration and maintainer enquiries: approved public contact route.

An issue tracker is not automatically a chat-based support service. Do not promise response times or service levels unless they are formally defined.

### 8.3 Maintainer identity

The shared template currently identifies Tanzim Hossain and links to the public portfolio, contact page, email and social profiles. These values must remain accurate and intentionally public.

If package ownership changes or a package has a different maintainer, update the maintainer block to match the actual ownership. Do not copy a personal contact block into a package where it would misrepresent responsibility.

Use direct URLs to public profiles where possible. Do not manually reconstruct a social handle when a verified profile URL is available.

---

## 9. AI-agent authoring workflow (AX)

An AI coding agent must be able to discover the package, understand the public contract, write accurate documentation, validate the result and report what it did. The workflow should be usable by both an agent and a human contributor.

### 9.1 Before editing: reconnaissance

1. Read the repository's applicable agent instructions and documentation policy.
2. Confirm the package path and exact published npm name.
3. Inspect the package manifest, exports, public entry points, declaration files and relevant source.
4. Inspect tests, CI/conformance configuration and maintained examples relevant to the package.
5. Review the current README, `ARCHITECTURE.md`, relevant RFC/ADR, changelog and compatibility documentation.
6. Identify the canonical documentation depth profile.
7. Record missing evidence and contradictions before writing claims.

Do not inspect every file in a large monorepo without a reason. Follow the package's public entry points and dependency graph to discover the relevant implementation.

### 9.2 Build the documentation model

Before drafting, identify:

- The package's primary user and job.
- The correct installation or invocation path.
- The smallest working public example.
- The public API or command surface.
- Required dependencies, optional integrations and ordering constraints.
- Supported and tested runtimes, versions and platform constraints.
- User-visible defaults, limits, errors and guarantees.
- Relevant NextRush packages and next steps.
- Existing architecture, RFC/ADR, migration and support references.

Keep this as a compact working model. Do not publish internal analysis or private implementation notes.

### 9.3 Draft safely

- Use the approved README template and the repository's canonical tier policy.
- Preserve the template's shared opening, navigation and closing structure unless an approved change says otherwise.
- Remove optional sections that do not provide real package-user value.
- Verify every placeholder before replacing it.
- Do not invent APIs, examples, version ranges, runtime support, package relationships, maintainer details or links.
- Do not expose internal-only exports, private vulnerability details, secrets or environment-specific paths.
- Keep the README focused on observable public behaviour.

### 9.4 Keep documentation synchronized without unnecessary churn

Assess whether the README change affects other documentation:

| Change type | Documentation impact to assess |
|---|---|
| Public API, installation or consumer-facing behaviour | README and possibly API reference / migration guide |
| Internal module boundaries, lifecycle, ownership or invariants | `ARCHITECTURE.md` |
| Both public behaviour and internal architecture | Both README and `ARCHITECTURE.md` |
| Approved architectural decision | Relevant ADR and/or RFC status/cross-links, according to project governance |
| Internal refactor with no documented behaviour/design change | Usually no README change; check architecture drift before deciding |

Do not update every document after every code change. Update documents whose documented claims are affected. When an agent changes implementation code, it must assess whether the package README or architecture document has become inaccurate and report the result—even when no documentation edit is required.

The README template alone cannot enforce this workflow. Repository-level agent instructions, contribution policy and CI checks may provide additional enforcement; follow those sources where they exist.

### 9.5 Verify and report

The agent's final report should state:

- The package name and documentation depth profile used.
- The key sources inspected.
- The sections created, changed or removed and why.
- Whether the Quick Start was executed or otherwise verified, and how.
- Link, anchor, Markdown and responsive-rendering checks performed.
- Whether the package tarball includes the intended README and required assets.
- Any unresolved conflict, unverified claim or maintainer decision still needed.

Never claim a validation passed if it was not actually run. Clearly distinguish automated checks from manual visual review.

---

## 10. Publishing and quality gates

A README is not ready merely because the Markdown source looks complete. Validate the final file as a package artifact.

### 10.1 Authoring checklist

- [ ] Read the repository's agent instructions and canonical documentation policy.
- [ ] Confirm the exact package name and assigned documentation depth profile.
- [ ] Inspect manifest, exports, public entry points, tests, CI and relevant examples.
- [ ] Verify package role, release status, API support tier and maintenance status from approved sources.
- [ ] Confirm the installation/invocation command and meta-package inclusion behaviour.
- [ ] Verify all API names, options, defaults, error behaviour and version-introduction claims.
- [ ] Distinguish supported runtimes from CI-tested runtimes.
- [ ] Resolve or report conflicts between metadata, implementation, CI, policy, website and RFC/ADR.
- [ ] Ensure the Quick Start contains all required setup and uses real public interfaces.
- [ ] Keep only sections that provide value for this package and its assigned depth.
- [ ] Verify package relationships and NextRush ecosystem links.
- [ ] Verify maintainer identity, public contact details and licence attribution.

### 10.2 Content and visual checklist

- [ ] The first screen identifies the package and makes install/Quick Start easy to reach.
- [ ] The tagline is specific and does not repeat the Overview.
- [ ] Badges are limited, accurate and point to the correct package/workflow.
- [ ] Tables are compact and remain readable at narrow widths.
- [ ] Code blocks have correct language labels and no accidental truncation.
- [ ] No large fixed-width ASCII diagrams or unnecessary images are present.
- [ ] Callouts are used sparingly and important information is not hidden in `<details>`.
- [ ] TOC anchors match the final headings; omitted sections have no TOC entries.
- [ ] Every link resolves and points to the intended package, repository, website or policy.
- [ ] No repeated filler, stale claims, empty headings or unresolved placeholders remain.
- [ ] Every HTML authoring comment and internal checklist has been removed from the published README.

### 10.3 Package artifact and rendering checklist

- [ ] The intended `README.md` is at the package root before packing/publishing.
- [ ] `npm pack --dry-run` (or the repository's equivalent package inspection) includes the expected README and required assets.
- [ ] `files`, ignore rules and workspace publishing configuration do not exclude the README or referenced assets.
- [ ] Relative links are used only when their targets are included and verified in the published artifact.
- [ ] The README is rendered in an npm-compatible preview or the actual npm package page.
- [ ] Narrow and wide layouts have been inspected; at minimum check phone-sized and desktop-sized widths.
- [ ] The Quick Start and important commands have been tested using the package's supported workflow.
- [ ] The final published version is checked when a release is made; a repository change alone does not update the npm page.

### 10.4 Suggested viewport checks

Use these as practical review widths, not as a promise that every browser/device behaves identically:

| View | Width | What to inspect |
|---|---:|---|
| Small phone | 360 px | Long names, code blocks, badges, tables and links |
| Typical phone | 390 px | Overall reading flow and first-screen density |
| Tablet | 768 px | Line length, content balance and tables |
| Desktop | 1280 px | Whitespace, hierarchy and full-page scanability |

### 10.5 Completion standard

A README is ready when its claims are supported, its examples are usable, its structure follows the template and tier policy, its links and package contents are verified, and its rendered layout is readable. A long README is not automatically a complete README; a short README is not automatically a good README.

---

## 11. Maintaining this guide and the template

The template and this guide form one documentation system and must evolve together.

When changing the README template:

1. Update the section map in this guide to match the template exactly.
2. Update section-specific authoring rules when a section is added, removed or renamed.
3. Update the visual, evidence, agent and publishing checklists where behaviour changes.
4. Verify that the README's built-in comments do not contradict this guide.
5. Test the result against representative packages from each documentation depth profile.
6. Record unresolved canonical-policy questions instead of introducing local rules.

When changing this guide:

1. Do not add a rule that contradicts the template or canonical repository policy.
2. Prefer one authoritative explanation and link to it rather than duplicating the same rule in multiple sections.
3. Keep rules actionable and testable; remove generic advice that does not change author behaviour.
4. Distinguish mandatory requirements from recommendations and conditional guidance.
5. Review the final guide with an AI agent and a human package maintainer to check that both can follow it.

### 11.1 Mandatory vs conditional language

Use these meanings consistently:

- **MUST / MUST NOT:** required for a publishable README or to prevent a serious correctness, security or compatibility issue.
- **SHOULD / SHOULD NOT:** the normal recommendation; depart only for a clear package-specific reason.
- **MAY:** optional technique or content.
- **Conditional:** include only when the package has the relevant behaviour or the section provides real user value.

Do not turn a preference into a mandatory project-wide rule without agreement and an authoritative policy source.

---

## 12. Final authoring principles

1. **User value before internal detail.** Explain what a developer can do before explaining how the package is built.
2. **Evidence before claims.** Verify every important public statement.
3. **Runnable examples before abstract explanations.** Let users try the package quickly.
4. **Consistent design, flexible depth.** Keep the NextRush identity while adapting content to the package.
5. **Observable contracts, not implementation dumps.** Public READMEs explain behaviour users can rely on.
6. **Responsive readability before visual tricks.** Use portable Markdown and simple layouts.
7. **Links before duplication.** Point to maintained platform documentation when a longer explanation already exists.
8. **Accurate support before confident wording.** Do not promise what the project has not approved or verified.
9. **AX and DX together.** Make the package easy for people and coding agents to discover, understand, use, verify and maintain.
10. **No filler.** Every section, badge, table, diagram and link must earn its place.