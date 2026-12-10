# dev-tooling Specification Delta

## ADDED Requirements

### Requirement: PTY-safe always-JSON CLI projections and stdout isolation
`@nextrush/dev` agent commands (`tree`, `routes`, `middleware`, `inspect`, `doctor`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`) SHALL emit `schema: 'nextrush.cli.v1'` JSON to `stdout` by default regardless of `stdout.isTTY` (using `--plain` for human output) and intercept `process.stdout.write` during entry import and request execution so user `console.log()` calls never corrupt JSON output.

#### Scenario: User console.log during import and request execution does not break JSON stdout
- **GIVEN** an application entry and middleware that both invoke `console.log('debug text')`
- **WHEN** `nextrush request /users --trace` runs inside a PTY (`isTTY === true`)
- **THEN** raw `stdout` SHALL parse as valid `nextrush.cli.v1` JSON with zero leading log text, and captured log lines SHALL appear inside the structured trace report

### Requirement: Universal functional and class entry loading with port-capture fallback
`@nextrush/dev` SHALL resolve functional `Application` exports, `@Module` classes, `RegisteredApplication` instances, and zero-arg factories without requiring live database boot for static inspection, while intercepting legacy top-level `serve()` / `listen()` calls via `AX_CAPTURE` so CLI commands never bind ports or hang.

#### Scenario: Functional app with top-level serve(app) is inspected without port binding
- **GIVEN** a functional application whose `src/index.ts` calls `await serve(app, { port: 8080 })`
- **WHEN** `nextrush inspect src/index.ts` or `nextrush routes src/index.ts` executes
- **THEN** the CLI SHALL capture `app`, print valid `nextrush.cli.v1` JSON, bind zero TCP ports, and exit `0` promptly

### Requirement: Workspace Project Model and pre-flight check receipt
`nextrush doctor --env` SHALL build `nextrush.project.v1` checking ESM `"type": "module"`, `tsconfig.json` decorator alignment, duplicate `@nextrush/*` copies in `node_modules`, and runtime engine compatibility, while `nextrush check` SHALL run `doctor --strict` and lockfile-guarded `diff` to emit a single `nextrush.receipt.v1` exit gate.

#### Scenario: Duplicate NextRush package versions or lockfile divergence are diagnosed deterministically
- **GIVEN** a workspace with mismatched `@nextrush/core` copies or a lockfile that diverged from `HEAD`
- **WHEN** `nextrush doctor --env` or `nextrush diff --base HEAD` runs
- **THEN** the CLI SHALL exit `1` with a structured `nextrush.error.v1` code and concrete remediation rather than an opaque module error
