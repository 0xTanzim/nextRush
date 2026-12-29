---
'@nextrush/class': patch
---

Accept object-form `@Controller({ path?: string })` (in addition to string `@Controller('/path')`), defaulting omitted `path` to `''` and throwing `CLASS_INVALID_DECORATOR_TARGET` for non-string `path` values. Exports `ControllerOptions` and `ControllerOptionsInput`. Fixes #155.
