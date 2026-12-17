# @nextrush/ax — Architecture

Extracted from `@nextrush/core` so the engine stays ~3.8k LOC of request pipeline while AX (~4.9k LOC) lives separately.

Depends on `@nextrush/core` for `compileApp` / `CompilableApplication` and application types. Core never depends on `@nextrush/ax`.
