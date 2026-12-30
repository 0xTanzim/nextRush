# Evidence Capture, DX/AX Rubric & Redaction

Load this reference during **Step 2 (Verify Installed Reality)** and **Step 5 (Redact & Deduplicate Gate)**.

## 1. Environment & Version Snapshot

Capture exact values from the consumer workspace (never guess):

```bash
node -v; bun -v; deno --version 2>/dev/null || true
grep -E '"(nextrush|@nextrush/[^"]+)"' package.json
```

Check lockfile (`pnpm-lock.yaml`, `bun.lock`, `package-lock.json`, `yarn.lock`) for resolved versions if `package.json` uses a range.

Record target runtime(s): `Node.js`, `Bun`, `Deno`, `Cloudflare Workers / workerd`, `Vercel/Netlify Edge`, `AWS Lambda / GCF / Azure Functions`, or `Next.js App Router`. Mark any runtime you did not execute as **`UNMEASURED`**.

## 2. NextRush AX Diagnostics (Use When Installed)

Prefer existing NextRush diagnostic outputs over prose descriptions:

```bash
bunx nextrush inspect --json
bunx nextrush doctor --json
bunx nextrush routes
bunx nextrush request /failing-path --trace
```

When an error occurs, record:
- HTTP status code
- Error envelope fields (`schema`, `code`, `message`, `status`)
- Whether `@nextrush/dev` / `@nextrush/ax` emitted an `agent-report.v2` or `reproStub` (paste the redacted stub)

If a runtime test reproduces the defect, prefer `toFetchHandler(app)` from `'nextrush/fetch'` (note: `app.fetch` was removed in v5) so the repro runs with zero port conflicts.

## 3. DX / AX Friction Tax Rubric

Quantify repetitive pain instead of saying "this feels clunky":

| Signal | What to Record |
|---|---|
| **Workaround size** | Lines of app-side glue code repeated per route/module |
| **Spread** | Number of files or modules forced to carry the same workaround |
| **Repetition** | Count of duplicate call sites (e.g., manual header/auth/validation blocks) |
| **Agent retry tax** | How many attempts or wrong API guesses happened before working code |
| **Error clarity** | Did the error state *what*, *why*, and *how to fix* without leaking internals? |
| **Ownership test** | Would 3+ independent NextRush apps benefit from solving this once in the framework? |

If the workaround is `< 10` lines in one app-specific place, recommend keeping it in app code rather than adding a framework abstraction.

## 4. Redaction & Deduplication Checklist

Before writing any file or drafting any GitHub issue, verify every line:

- Replace secrets, JWTs, API keys, passwords, signing secrets, session cookies, and OAuth tokens with `<REDACTED>`.
- Remove `.env` contents, database URLs, internal service hostnames, private IP addresses, and customer emails/IDs.
- Strip proprietary business rules, table names, and domain logic; keep only the minimal synthetic schema/payload needed to reproduce.
- Check if `gh` CLI is available and search existing issues:

```bash
gh issue list --repo 0xTanzim/nextRush --state all --limit 20 --search "<keywords>"
gh label list --repo 0xTanzim/nextRush --limit 50
```

- When `gh` is unavailable or unauthenticated, tell the user to search https://github.com/0xTanzim/nextRush/issues and mark duplicate check as `skipped — no gh/network access`.
