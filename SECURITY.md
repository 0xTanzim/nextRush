# Security Policy

## Supported Versions

Security fixes are applied to the current major release line of NextRush.

| Version | Supported |
| --- | --- |
| `4.x` (current) | Yes |
| `< 4.0` | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, report them privately using one of the following channels:

1. **GitHub Private Vulnerability Reporting (preferred):**
   Open a private security advisory at https://github.com/0xTanzim/nextRush/security/advisories/new.
2. **Email:**
   Send details to `tanzimhossain2@gmail.com` with the subject `[SECURITY] NextRush — <short summary>`.

### What to Include

- Affected package(s) and version(s) (e.g., `@nextrush/core@4.x`, `nextrush@4.x`)
- Target runtime(s) (Node.js, Bun, Deno, Cloudflare Workers, etc.)
- Clear reproduction steps or a minimal proof-of-concept
- Potential impact and any suggested remediation (if known)

### Response Timeline

- **Acknowledgment:** Within 48 hours
- **Initial triage & severity assessment:** Within 5 business days
- **Fix & coordinated disclosure:** Target 7–14 days for Critical/High issues, coordinated with the reporter before publishing a GitHub Security Advisory and npm patch release.

## Supply-Chain & Release Integrity

- Official releases are published from GitHub Actions with npm cryptographic provenance (`--provenance` / Sigstore).
- Core framework packages (`@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, adapters, and middleware) maintain zero third-party runtime dependencies.
