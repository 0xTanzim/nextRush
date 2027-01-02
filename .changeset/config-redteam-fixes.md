---
"@nextrush/config": patch
---

Harden `@nextrush/config` redaction and file loading (red-team & Grok audit fixes):

- Redact non-plain config objects safely without leaking secret values or throwing.
- Refuse symlinked config files via `O_NOFOLLOW` when reading from disk.
