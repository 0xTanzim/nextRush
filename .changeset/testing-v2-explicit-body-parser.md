---
"@nextrush/testing": major
---

Remove the undocumented hand-rolled auto-body-parser from `TestModule.compile()` and add an explicit `bodyParser?: boolean | BodyParserOptions` option on `TestModuleConfig` delegating to `@nextrush/body-parser` (RFC-062, ADR-0044 Call 5).

### Migration

If a test relies on parsed JSON or form bodies inside `createTestModule(...)`, pass `bodyParser: true` (or `bodyParser: { ...options }`), or mount `bodyParser()` explicitly in `middlewares`.
