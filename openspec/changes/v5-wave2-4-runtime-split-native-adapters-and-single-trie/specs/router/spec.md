## ADDED Requirements

### Requirement: `@nextrush/router` uses one production compiled trie (gated on Spike A) at `<= 13.0 kB`
When Spike A passes all correctness, fuzz/DoS, and benchmark gates, `@nextrush/router` SHALL consolidate its overlapping lookup/dispatch stack (`dod-table`, `walk-pool`, `find-node`, `match-route`, `dispatch`) into one production compiled trie (`<= 13.0 kB` minified) preserving 100% route precedence, parameter constraint, wildcard, auto-HEAD, and dot-segment rejection invariants.

#### Scenario: Consolidated single-trie router passes all existing fuzz, DoS, precedence, constraint, and auto-HEAD suites within budget
- **GIVEN** the consolidated single-trie router compiled with `esbuild --bundle --minify`
- **WHEN** the full `@nextrush/router` test suite, seeded `fast-check` differential precedence tests, and `N=1000` cold-build benchmark execute
- **THEN** `router-leaf` stays `<= 13.0 kB` minified (excluding cold `./ax` and `accept-query`), 100% of existing router and conformance tests pass, 2-param/wildcard throughput stays within `<= 1.05×` of the prior `dod-table` baseline, and `N=1000` cold build is `>= 3×` faster
