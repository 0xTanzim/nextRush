# Delta for public-surface-lock

## ADDED Requirements

### Requirement: Public surface locks cover HTTP `QUERY` additions

Package surface-lock tests for `@nextrush/types`, `@nextrush/router`, `@nextrush/class`, and `nextrush` SHALL include `'QUERY'` in `HTTP_METHODS`, `acceptQuery`, `HttpQuery`, and `AcceptQuery` in their locked runtime and type exports.

#### Scenario: Surface-lock tests verify new `QUERY` exports
- **WHEN** surface-lock test suites run across `@nextrush/types`, `@nextrush/router`, `@nextrush/class`, and `nextrush`
- **THEN** the locked runtime and type export lists match the updated public API exactly
