# NextRush Templates

Canonical, professional-standard templates for the project's recurring documentation and engineering records.

Copy the relevant template, investigate the actual package or change, replace all placeholders with verified information, remove authoring instructions and unused optional sections, and complete its built-in **Done Checklist** before publishing.

## The set

| Template | Location | Use for | Primary rendering target |
|---|---|---|---|
| **Package README** | [`package-readme.template.md`](./package-readme.template.md) | Every published package's `README.md` — its public npm landing page | npm + GitHub |
| ↳ README Authoring Guide | [`package-readme-authoring-guide.md`](./package-readme-authoring-guide.md) | Authoring rules, evidence requirements, visual standards, agent workflow and publishing verification | Internal reference |
| **Package ARCHITECTURE** | [`package-architecture.template.md`](./package-architecture.template.md) | Every package's `ARCHITECTURE.md` — internal design and engineering documentation | GitHub |
| **RFC** | [`../RFC/TEMPLATE.md`](../RFC/TEMPLATE.md) | A design proposal, significant technical change or architectural proposal | GitHub |
| **ADR** | [`../adr/TEMPLATE.md`](../adr/TEMPLATE.md) | A concise record of an architectural or engineering decision | GitHub |

## Package README ≠ ARCHITECTURE

These documents serve different audiences and answer different questions.

- **README.md — How to use it.** The public-facing package landing page. It explains what the package does, when to use it, how to install it, how to work with its public interface, and where to find further help. It is published to npm and must be designed for npm's actual Markdown rendering behaviour.
- **ARCHITECTURE.md — How it works and why.** The internal engineering document. It explains package responsibilities, boundaries, dependencies, execution and state models, invariants, performance, failure behaviour and engineering decisions.

Each package maintains both documents, with appropriate cross-links.

### Rendering responsibilities

**README**
- Use portable Markdown and conservative HTML.
- Avoid Mermaid because npm does not provide the same Mermaid rendering experience as GitHub.
- Avoid custom CSS, scripts, iframes and layout-dependent HTML.
- Prefer compact lists and readable code examples over wide tables and fixed-width diagrams.
- Use stable absolute URLs for external images and badges.
- Verify relative links and assets against the actual published package page.
- Test the final README on npm, not only in a local editor or GitHub preview.

**ARCHITECTURE**
- Use Mermaid diagrams where they genuinely explain the design.
- Prefer diagrams appropriate to the subject: sequence, state, component, data model or dependency relationships.
- Link important architectural claims to relevant source files, tests, specifications and decisions.
- Keep internal design details out of the public README unless they help package users.

## Documentation depth follows package tier

Both package templates scale according to the canonical package documentation policy:

[`engineering-documentation` skill](../../.github/skills/engineering-documentation/SKILL.md)

- **Tier 1** — Foundational and core packages. Provide comprehensive documentation appropriate to their complexity, public surface and engineering responsibilities.
- **Tier 2** — Middleware, extensions and other moderately complex packages. Cover the problem, installation, usage, important options, integrations and relevant internal design.
- **Tier 3** — Smaller adapters, developer tools and focused utilities. Keep documentation concise while preserving essential installation, runnable usage, public interface, compatibility and navigation information.

The package's documentation tier determines documentation depth. It does **not** determine API stability, release maturity or maintenance status. These are separate classifications.

Do not duplicate package-tier assignments in individual templates or this index. The canonical documentation policy owns those assignments.

## Conventions shared by all templates

- **Verify before documenting:** inspect actual implementation, package metadata, tests, CI, release history and governing documentation as appropriate.
- **Prefer references over copies:** link the RFC, ADR, architecture document or steering policy that owns a decision instead of maintaining conflicting copies.
- **Separate facts from assumptions:** implemented behaviour, tested behaviour, officially supported behaviour and intended design are not interchangeable.
- **Keep documentation useful:** remove irrelevant optional sections instead of filling them with generic statements.
- **Remove authoring guidance:** delete HTML comments, placeholder instructions and other template-only material before publishing.
- **Preserve the Done Checklist:** complete the relevant checklist before treating the document as finished.
- **Maintain document consistency:** when a change affects public usage, review the README; when it affects internal design, review ARCHITECTURE; update both when both are affected.
- **Keep links valid:** verify repository-relative links, published package links, badges and external resources.
- **Make documents agent-friendly:** use clear headings, descriptive links, explicit boundaries, verifiable claims and useful navigation.
- **Avoid duplicated global policy:** templates should reference canonical project rules instead of independently redefining them.

## RFC and ADR relationship

RFCs and ADRs have different responsibilities.

- **RFC:** proposes a change and explains the problem, alternatives, design, trade-offs, risks and implementation considerations.
- **ADR:** records a decision, its context, the chosen approach and its consequences.

An RFC may lead to an ADR when a lasting architectural or engineering decision needs a separate record. Not every RFC or implementation change requires an ADR.

Use the governing RFC and ADR conventions rather than treating the two documents as interchangeable.

## Publishing and maintenance

Before adopting or changing a template:

1. Check its companion authoring guide, if one exists.
2. Verify that the template and guide describe the same structure and rules.
3. Test the template against representative Tier 1, Tier 2 and Tier 3 examples where applicable.
4. Check links, placeholders, rendering behaviour and document navigation.
5. Confirm that the template does not conflict with canonical steering policies or existing engineering decisions.
6. Update this index whenever a template is added, renamed, moved or substantially redesigned.

The goal is a consistent documentation system across NextRush—not identical documents regardless of package purpose or complexity.