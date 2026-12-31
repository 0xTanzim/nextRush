# Inspect & Debug Your NextRush App (Optional CLI Helpers)

`@nextrush/dev` includes optional terminal commands to inspect routes, catch common setup bugs, and test endpoints locally without starting a listening socket. Every command outputs JSON by default; add `--plain` for human-readable output.

```bash
bun add -d @nextrush/dev
```

## Everyday debugging commands

| Command | What it does |
|---|---|
| `bunx nextrush routes` | Lists every registered route, HTTP method, and path pattern |
| `bunx nextrush inspect` | Shows mounted routers, middleware order, and route metadata (`--strict` exits 1 on issues) |
| `bunx nextrush doctor` | Flags missing `errorHandler`, shadowed routes, DI scope problems, and body-before-auth ordering |
| `bunx nextrush request /health` | Runs one request in-process against your app and prints per-stage timing, status, and redacted headers/JSON body |
| `bunx nextrush benchmark --runs 3` (alias: `bunx nextrush bench`) | Closed-loop statistical route benchmark for regression gating (`--wire`, `--save`, `--baseline`, `--base HEAD`) |
| `bunx nextrush diff --base HEAD` | Checks for unintended route, contract, or security changes against a git ref |

## Quick local verification workflow

```bash
bunx nextrush routes --plain
bunx nextrush inspect
bunx nextrush doctor
bunx nextrush request /users --method GET
bunx nextrush bench --runs 3 --plain
bunx nextrush diff --base HEAD
```

Send headers or JSON bodies when debugging mutations:

```bash
bunx nextrush request /items \
  --method POST \
  --header "content-type: application/json" \
  --body '{"name":"Widget","slug":"widget"}' \
  --trace
```

Look up any diagnostic code printed by `doctor`:

```bash
bunx nextrush docs NR_SEC_BODY_BEFORE_AUTH
```

Entries default to `src/app.ts` (falling back to `src/index.ts`). Pass `--entry path/to/app.ts` if your app lives elsewhere.

## Full CLI and programmatic reference

For the full command catalog (`tree`, `middleware`, `explain`, `batch`, `snapshot`, `check`, `benchmark`, `search`, `schema`, `agent-init`), JSON schema details, and programmatic `@nextrush/ax` usage, see [https://nextrush.dev/docs/reference/ax](https://nextrush.dev/docs/reference/ax).
