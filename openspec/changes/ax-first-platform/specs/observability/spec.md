# observability Specification Delta

## ADDED Requirements

### Requirement: Production AI SRE remediation metadata and replayability levels in agent-report.v2
Auth-gated `GET /_nextrush/agent-report` (`schema: 'nextrush.agent-report.v2'`) SHALL enrich each `AgentReportErrorGroup` with deterministic `fingerprint`, `code`, `fix`, `docs`, `retryable`, and a redacted `reproStub` carrying an explicit `replayability: 'metadata-only' | 'fixture-backed' | 'environment-reproduced'` classification, while keeping sensitive headers, cookies, queries, and bodies redacted.

#### Scenario: Authorized SRE agent retrieves actionable error group with honest replayability level
- **GIVEN** an application with `observe()` endpoints authorized and a route throwing a branded error under traffic
- **WHEN** an authorized operator queries `GET /_nextrush/agent-report`
- **THEN** the matching `errors[]` entry SHALL include `fingerprint`, `code`, `fix`, `retryable`, and a secret-free `reproStub` explicitly marked `replayability: 'metadata-only'`
