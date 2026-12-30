---
"@nextrush/auth": patch
"@nextrush/body-parser": patch
"@nextrush/core": patch
"@nextrush/ax": patch
---

Harden v5 `beta.2` dogfooding findings and Day-Zero auth/body-parser/AX invariants:
- **`@nextrush/body-parser`**: Stamp `StageEffects.NONE` (instead of `READS_BODY`) when `lazy: true` across `json()`, `text()`, `urlencoded()`, `raw()`, and `bodyParser()` so global `json({ lazy: true })` composes cleanly with route-level auth and `validate({ body })`.
- **`@nextrush/auth`**: Parameterize `getAuth<TRole, TPermission>()` and `requireAuth<TRole, TPermission>()`; remove erroneous `ENFORCES_AUTHZ` from `auth.optional()`; make `auth.protect()` composable across stacked `auth.optional()`/`auth.protect()` and step-up auth (`reauthenticate`, `refreshAuthority`); add `crossTenantDenialMode: '404'` parity in `resolveAuthority()`; enforce strict canonical scope-identifier validation and fail-closed `requireScope({})`; enforce `>= 16` non-whitespace chars on configured `auditHashSalt`; short-circuit async auth stages on `ctx.signal.aborted`; and add `ctx.rawBody` fallback in `verifyWebhook()`.
- **`@nextrush/core` & `@nextrush/ax`**: Align `verifyStageList()`, `checkOrder()`, and `NR_SEC_BODY_BEFORE_AUTH` so secondary defense-in-depth / step-up `ENFORCES_AUTHN` and route rate limiting after prior `ENFORCES_AUTHN` are permitted while unguarded inversions remain fail-closed; suppress false `NR_SEC_UNVALIDATED_BODY` on `DELETE` routes when `READS_BODY` comes solely from `skipOnBodyless: true` parsers.
