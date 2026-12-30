# router

## Purpose

The `@nextrush/router` segment-trie router: how requests are matched (O(k) static and param/wildcard
lookup, static-over-trie precedence, percent-decoding, case-folding, degenerate-path safety),
how routes are registered (direct, `all()`/`@All` single any-method entries, prefix, mount, group),
how a match is materialized (single `RouteMatch`, fast-property params exposing no `Object.prototype`,
shared frozen
`EMPTY_PARAMS`, clean 404/405 dispatch), and the concurrency-safety, allocation, module-size
(≤300-line files), internal-dedup, documentation-accuracy, and future-radix-RFC discipline that
keep the package correct and honest. Behavior is pinned byte-identical to the pre-optimization
matcher by a differential harness, allocation micro-benchmarks, and CPU-pinned A/Bs.

## Requirements

### Requirement: Static route lookup drops the per-request key string

The static-route store SHALL be method-nested so lookup selects by method and probes by path,
without building a `` `${method} ${path}` `` key string per request. Method-miss, trailing-slash,
`all()`, and static-over-trie precedence SHALL be preserved.

#### Scenario: A static hit resolves without a per-request key string
- **WHEN** a request matches a registered static route
- **THEN** the handler and executor are returned with the shared `EMPTY_PARAMS`, and no `"METHOD path"` string is allocated for the lookup

#### Scenario: An unregistered method on a known path misses
- **WHEN** `GET /x` is registered and a `POST /x` request arrives
- **THEN** the match misses (returns null), so `allowedMethods()` can still respond 405

#### Scenario: A trailing slash on a static route still matches (non-strict)
- **WHEN** `/users` is registered (non-strict) and `/users/` is requested
- **THEN** it matches the same handler

#### Scenario: `all()` registers every method on the nested map
- **WHEN** a path is registered via `all()` and requested with any HTTP method
- **THEN** each method resolves to the handler

#### Scenario: A static hit is preferred over a param/trie match for the same path
- **WHEN** both `/users/me` (static) and `/users/:id` (param) are registered and `/users/me` is requested
- **THEN** the static `/users/me` handler matches, and the trie walk is not consulted for it

### Requirement: All registration flows populate the method-nested static map

Direct registration, `all()`, router `prefix`, sub-router `mount`/`use` (copied routes), and
`group()` SHALL all populate the method-nested static map correctly, and `reset()` SHALL clear it
fully (outer and inner maps), with no ghost entries.

#### Scenario: A prefixed static route resolves under its prefix
- **WHEN** a router with `prefix: '/api'` registers `/health` and `/api/health` is requested
- **THEN** it resolves to the handler

#### Scenario: A mounted sub-router's static routes resolve
- **WHEN** a sub-router with a static route is mounted at a prefix and a matching request arrives
- **THEN** the copied static route resolves through the nested map

#### Scenario: reset() clears the nested map fully
- **WHEN** `reset()` is called after routes were registered
- **THEN** all static entries (every method's inner map) are cleared and subsequent matches miss

### Requirement: A matched request allocates a single RouteMatch object

The match path SHALL produce the `RouteMatch` in one allocation per matched request rather than a
`matchRoute` result plus a separate `resolveMatch` wrapper. The `RouteMatch` shape
(`handler`, `params`, `middleware`, `executor`) SHALL be unchanged, and `middleware`
(`routerMiddleware`) SHALL be attached exactly once.

#### Scenario: One object is built per matched request
- **WHEN** any request matches a route
- **THEN** exactly one `RouteMatch` object is constructed (not a result object plus a wrapper), carrying the same fields as today

#### Scenario: The router middleware is attached to the single object
- **WHEN** a route matches on a router that has router-level middleware
- **THEN** the returned `RouteMatch.middleware` is that `routerMiddleware`, attached once

### Requirement: Parameter matching preserves all behavior after the tuple-array and backtrack rewrite

Rewriting the param walk to avoid per-segment tuple arrays and to materialize params once on the
successful terminal path (removing the backtrack `Reflect.deleteProperty`) SHALL preserve every
observable matching behavior.

#### Scenario: Static beats param beats wildcard at each node
- **WHEN** `/users/me` (static), `/users/:id` (param), and `/users/*` (wildcard) are all registered and `/users/me` is requested
- **THEN** the static `/users/me` handler matches (not the param or wildcard)

#### Scenario: Backtracking leaves no stale param bindings
- **WHEN** `/a/:x/c` and `/a/b/d` are registered and `/a/b/c` is requested
- **THEN** it matches `/a/:x/c` with `params.x === 'b'` (the static `b` branch is tried first, fails at `c`, and the walk backtracks to the param branch), with no stale/leftover params

#### Scenario: Nested parameters bind correctly
- **WHEN** `/a/:x/b/:y` is registered and `/a/1/b/2` is requested
- **THEN** `params.x === '1'` and `params.y === '2'`

#### Scenario: Param values keep original case when case-insensitive
- **WHEN** the router is case-insensitive (default) and `/users/:id` is requested as `/Users/AbC`
- **THEN** the route matches and `params.id === 'AbC'` (original case preserved; lookup used the lowercased path)

#### Scenario: Param values are percent-decoded, with a raw fallback
- **WHEN** `decode` is enabled and `/users/:id` is requested as `/users/a%20b`
- **THEN** `params.id === 'a b'`; and when the value is malformed (`%zz`, `%`, or a truncated `%2`) it falls back to the raw segment without throwing

#### Scenario: A wildcard captures the original-case remainder
- **WHEN** `/files/*` is registered and `/files/A/b/c` is requested
- **THEN** `params['*'] === 'A/b/c'`

#### Scenario: A wildcard can capture an empty remainder as today
- **WHEN** `/files/*` is registered and `/files` (or `/files/`) is requested
- **THEN** the match result equals the current matcher's (empty-capture behavior preserved, not changed by the rewrite)

#### Scenario: A param combined with a trailing wildcard binds both
- **WHEN** `/a/:x/*` is registered and `/a/1/b/c` is requested
- **THEN** `params.x === '1'` and `params['*'] === 'b/c'`

#### Scenario: An empty param segment behaves as today
- **WHEN** a request that would bind an empty `:param` segment is matched (e.g. `/users/` against `/users/:id`, non-strict)
- **THEN** the result is identical to the current matcher (no new match or miss introduced)

#### Scenario: A trailing slash on a param route (non-strict) behaves as today
- **WHEN** `/users/:id` is registered (non-strict) and `/users/42/` is requested
- **THEN** it matches with `params.id === '42'`, identical to today

#### Scenario: A param-less trie match returns the shared EMPTY_PARAMS
- **WHEN** a request matches a route through the trie that binds no `:param`/`*`
- **THEN** the returned `params` is the shared frozen `EMPTY_PARAMS` sentinel, not a fresh object

### Requirement: Bound params expose no `Object.prototype` members (prototype-pollution safety and consistency)

The per-request params object materialized by the walk SHALL have a prototype chain that excludes
`Object.prototype` (consistent with the frozen `EMPTY_PARAMS`), so a route param named `__proto__`,
`constructor`, or `prototype` binds as an OWN key and cannot mutate `Object.prototype`, and
non-bound keys do not resolve to inherited `Object.prototype` members.

The container SHALL additionally keep V8 fast (non-dictionary) properties, so that property reads
in application code remain inline-cacheable. `Object.create(null)` satisfies the safety half of this
requirement but violates the performance half — it yields a dictionary-mode object. Containers are
therefore derived from a shared null-prototype base object (`Object.create(NULL_PROTO)`), which
satisfies both. The immediate prototype is consequently NOT `null`; the chain terminates in `null`
one hop later, and `Object.prototype` is never in it.

#### Scenario: A param named __proto__ binds as an own key without polluting the prototype
- **WHEN** a route `/:__proto__` is registered and `/danger` is requested
- **THEN** `params.__proto__` is the own string value `'danger'`, `Object.prototype` is not mutated, and no other object gains a polluted property

#### Scenario: Non-bound keys are undefined on params
- **WHEN** a matched `params` object is inspected for a key that was not bound (e.g. `params.toString`)
- **THEN** it is `undefined` (no inherited `Object.prototype` member is reachable)

#### Scenario: The params container is not in V8 dictionary mode
- **WHEN** a matched `params` object with one or more bound params is inspected with `%HasFastProperties`
- **THEN** it reports `true`, and walking its prototype chain never encounters `Object.prototype`

### Requirement: Percent-decoded param and wildcard values never re-segment the path

Decoding SHALL apply to the extracted segment/remainder value only, never re-splitting the path;
an encoded slash (`%2F`) or encoded dot (`%2E`) in a value SHALL NOT create new path segments or
change which route matched (path-traversal / request-smuggling safety).

#### Scenario: An encoded slash stays within a single param value
- **WHEN** `/files/:name` is registered (decode enabled) and `/files/a%2Fb` is requested
- **THEN** the route matched is still `/files/:name`, `params.name === 'a/b'`, and NO `/files/a/b` structural match is produced

#### Scenario: Encoded dots do not enable traversal segments
- **WHEN** a request contains encoded dot sequences in a segment (e.g. `%2E%2E`)
- **THEN** they decode into the value only and never split into `..` path segments that alter routing

### Requirement: The post-match Object.keys loop is removed

`matchRoute` SHALL determine whether any params were bound via a walk-time count rather than an
`Object.keys(params)` post-loop, returning `EMPTY_PARAMS` when zero were bound.

#### Scenario: No post-match key scan is performed
- **WHEN** a param route is matched
- **THEN** the presence of params is known from the walk (no `Object.keys` array is allocated), and a zero-param match returns `EMPTY_PARAMS`

### Requirement: A single canonicalization function owns request-path normalization

`@nextrush/router` SHALL export one `canonicalizePath()` function that is the only place request-path
normalization is defined: case handling, repeated-slash collapsing, trailing-slash policy, and
dot-segment handling. Every consumer that makes a decision from a request path — route matching,
mounted-router prefix matching, `app.use(prefix, …)` matching, and security middleware path
exemptions — SHALL derive that decision from this function's output. No consumer SHALL re-implement
any part of the normalization.

Its result SHALL additionally carry a `valuePath`: the same query-stripped, slash-collapsed,
trailing-slash-stripped path with the request's original casing preserved. `path` remains the
case-folded string used for matching, and `valuePath` is the string parameter and wildcard values
are extracted from. When no case folding occurred, the two SHALL be the same string value. Route
dispatch SHALL pass both to the matcher rather than re-deriving either, and SHALL NOT fold the
extraction string.

#### Scenario: Matching and policy agree on one value

- **WHEN** a request path is normalized for route matching and the same path is tested by a
  path-prefix middleware
- **THEN** both operate on the identical canonical string, so a path that reaches a handler cannot
  bypass a guard registered for that prefix

#### Scenario: The function is deterministic and idempotent

- **WHEN** `canonicalizePath()` is applied twice to the same input
- **THEN** the second application returns its input unchanged

#### Scenario: A canonical path is produced once per request

- **WHEN** a request is dispatched
- **THEN** canonicalization runs once and its result is reused by every consumer, not recomputed per
  middleware

#### Scenario: Repeated slashes and trailing slashes normalize as before

- **WHEN** `//a//b`, `/a/b/`, or `///` is canonicalized under non-strict options
- **THEN** the result is identical to today's `collapseAndStrip` output for the same options

#### Scenario: The real dispatch path does not re-normalize an already-canonical string

- **WHEN** a request is dispatched through `createCompiledRoutesMiddleware` (the real standalone
  dispatch path, which already calls `canonicalizePath()` before matching)
- **THEN** the router's internal match step does not independently re-run its own fold/collapse
  normalization on the already-canonical path — the "produced once per request" guarantee holds
  for the actual dispatch path, not only in principle for a caller that chooses to honor it

#### Scenario: Standalone matching still normalizes its own input

- **WHEN** `Router.match(method, path)` is called directly (not through
  `createCompiledRoutesMiddleware`) with a raw, non-canonical path — as a direct API caller or a
  test would
- **THEN** the match step still normalizes the input itself, exactly as it does today, since this
  caller never ran `canonicalizePath()` first

#### Scenario: The canonical result carries a structure-identical, case-preserved value path

- **WHEN** a request path containing uppercase is canonicalized for a case-insensitive router
- **THEN** `path` is the case-folded string used for matching, `valuePath` has the identical segment
  and separator structure with the original casing preserved, and neither is recomputed during
  dispatch

#### Scenario: The public match signature is unchanged

- **WHEN** `Router.match(method, path)` is called directly with the documented two arguments
- **THEN** it behaves exactly as before; the case-preserved value path is supplied only by the
  dispatch path, and a caller that does not supply one gets today's behaviour

### Requirement: Dot segments in a request path are rejected, not resolved

A request target whose path contains a `.` or `..` segment — literally or in any percent-encoded form
that decodes to one — SHALL be rejected with `400 Bad Request` before route matching and before any
middleware that makes a path-based decision runs. The framework SHALL NOT resolve dot segments into a
different path, because resolving creates a divergence between the path a front-end proxy authorized
and the path the application dispatched.

A segment counts as a dot segment when, after replacing every `%2e`/`%2E` occurrence with `.`, it
equals `.` or `..` — so mixed spellings such as `.%2e`, `%2e.` and `%2e%2e` are rejected too. Percent
decoding of a parameter *value* stays unaffected: only a whole segment is judged.

Where the runtime normalizes the request target before the framework can observe it, rejection is not
implementable at that layer. That platform limit SHALL be reported through the negotiated
request-target capability, documented per adapter, and reflected in the conformance expectation
(capability-driven) — it SHALL NOT be silently promised away as uniform behaviour.

#### Scenario: A literal parent-directory segment is rejected

- **WHEN** a request for `/api/webhooks/../admin` arrives
- **THEN** the response is 400 and no route handler or path-based middleware runs

#### Scenario: A percent-encoded dot segment is rejected

- **WHEN** a request for `/api/%2e%2e/admin` or `/api/%2E%2E%2Fadmin` arrives
- **THEN** the response is 400

#### Scenario: A double-encoded dot segment is rejected

- **WHEN** a request for `/api/%252e%252e/admin` arrives
- **THEN** the request is rejected or fails to match, and never resolves to `/admin`

#### Scenario: A mixed literal and encoded dot segment is rejected

- **WHEN** a request for `/api/.%2e/admin`, `/api/%2e./admin` or `/api/%2E%2e/admin` arrives
- **THEN** the response is 400

#### Scenario: A single-dot segment is rejected

- **WHEN** a request for `/api/./users` arrives
- **THEN** the response is 400

#### Scenario: A filename containing dots is not affected

- **WHEN** a request for `/files/archive.tar.gz` or `/files/..hidden.txt` arrives
- **THEN** the path is accepted — only a whole segment equal to `.` or `..` is rejected

#### Scenario: Dots inside a percent-encoded parameter value are not affected

- **WHEN** a request for `/users/a%2Eb` arrives where `a.b` is a legitimate parameter value
- **THEN** the path is accepted and the parameter decodes to `a.b`

#### Scenario: Rejection precedes authentication and body parsing

- **WHEN** a request with a dot segment arrives carrying a body and credentials
- **THEN** the 400 is emitted without reading the body and without running authentication middleware

#### Scenario: A runtime that normalizes the target first reports the limitation

- **WHEN** a runtime normalizes the request target before the application observes it
- **THEN** its negotiated capabilities report that the raw request target is unavailable, the adapter
  documents the resulting limit, and the conformance suite asserts the documented outcome rather than
  a uniform 400

### Requirement: The canonical matched path is observable, and the raw target is preserved

The request Context SHALL expose the canonical path the router matched as `ctx.path`, and SHALL expose
the untouched request target path as `ctx.originalPath`. Both SHALL exclude the query string. This is
a **BREAKING** change to `ctx.path` semantics; the migration path is `ctx.originalPath` for any
consumer that requires the raw value.

#### Scenario: ctx.path equals what the router matched

- **WHEN** a request whose target differs from its canonical form (repeated slashes, trailing slash)
  is dispatched
- **THEN** `ctx.path` equals the canonical string the router matched, not the raw target

#### Scenario: ctx.originalPath preserves the raw target

- **WHEN** the same request is dispatched
- **THEN** `ctx.originalPath` equals the raw target path exactly, including original casing and
  repeated slashes

#### Scenario: Both exclude the query string

- **WHEN** a request for `/a//b?x=1` is dispatched
- **THEN** neither `ctx.path` nor `ctx.originalPath` contains `?x=1`

#### Scenario: An unmatched request still exposes both values

- **WHEN** a request does not match any route and reaches the 404 path
- **THEN** `ctx.path` and `ctx.originalPath` are both populated and consistent

### Requirement: Prefix and mount matching uses router normalization

`app.use(prefix, middleware)` and mounted-router prefix resolution SHALL determine whether a request
falls under a prefix using the router's own canonicalization and segment-boundary rules, so
application code never needs a hand-written `startsWith` comparison to gate a route group.

#### Scenario: A prefix guard fires for every form the router accepts

- **WHEN** middleware is mounted at `/admin` and requests arrive for `/admin/users`,
  `/admin/users/`, and `//admin//users`
- **THEN** the middleware runs for all of them

#### Scenario: A prefix matches only on a segment boundary

- **WHEN** middleware is mounted at `/admin` and a request arrives for `/administrator`
- **THEN** the middleware does not run

#### Scenario: The prefix itself matches

- **WHEN** middleware is mounted at `/admin` and a request arrives for `/admin`
- **THEN** the middleware runs

#### Scenario: Nested mounts compose without re-normalizing

- **WHEN** a router mounted at `/api` contains a router mounted at `/admin` and a request arrives for
  `/api/admin/x`
- **THEN** the inner middleware runs and the canonical path is computed once for the request

### Requirement: Case-normalization is fast-pathed byte-identically for all inputs, including non-ASCII

`normalizePathForMatch` SHALL skip `toLowerCase()` only when the result is provably identical, so
any character `toLowerCase()` would change — including non-ASCII / unicode uppercase — still folds.
Results SHALL be byte-identical to always calling `toLowerCase()`.

The default remains `caseSensitive: false` (case-insensitive matching) — flipping the default to
`true` per RFC-029 is deferred to a future major-release-lane change and has NOT shipped; RFC-029 is
pre-approved for that future flip (`docs/RFC/request-data/029-canonical-request-path.md` §15). When
case folding is enabled (the default), the folded value SHALL be the value published as `ctx.path`, so
no consumer ever compares against a differently-cased string than the router matched.

#### Scenario: An already-lowercase ASCII path is not re-allocated
- **WHEN** a lowercase request path is normalized for a case-insensitive router
- **THEN** the result equals today's and no new lowercased string is allocated

#### Scenario: A non-ASCII uppercase path still folds identically
- **WHEN** a case-insensitive route matches a path containing non-ASCII uppercase (e.g. `/Ürl`)
- **THEN** the normalized path equals `path.toLowerCase()` exactly (the fast-path does not wrongly skip folding), so unicode case-insensitive matching is unaffected

#### Scenario: Case-insensitive param matching needs no second normalize pass
- **WHEN** a case-insensitive param route is matched
- **THEN** the match resolves and param casing is correct without running `normalizePathForMatch` twice

#### Scenario: The hasParamRoutes gate still skips the walk for static-only routers
- **WHEN** a router has only static routes and a request misses the static map
- **THEN** the tree walk is skipped entirely (returns null immediately)

#### Scenario: An opted-in case-insensitive router publishes the folded path

- **WHEN** a router configured `caseSensitive: false` (the default) matches `/ADMIN/users` against a
  route registered at `/admin/users`
- **THEN** the route matches **AND** `ctx.path` is `/admin/users`, so a path-prefix guard for
  `/admin` sees the same value the router matched

### Requirement: Degenerate and pathological paths are handled safely (critical flow)

Root, empty, and repeated-slash paths SHALL match as today, and the rewrite SHALL NOT introduce new
unbounded stack growth relative to the current matcher for very deep paths. An iterative walk is
preferred so a pathological segment count cannot overflow the stack.

#### Scenario: Root and empty-segment paths match as today
- **WHEN** `/` is requested, or a path with repeated/empty segments (`//a//b`, `///`) is requested
- **THEN** the result is identical to the current matcher (double-slash collapse and root handling preserved)

#### Scenario: A very deep path does not crash differently than today
- **WHEN** a path with a very large number of segments is matched
- **THEN** it resolves or misses without a new failure mode (no newly-introduced stack overflow); the rewrite does not worsen worst-case depth and, where practical, walks iteratively

### Requirement: Matching is concurrency-safe with no shared mutable state

The match path SHALL NOT reuse a per-router mutable scratch/params object across matches; each
matched request gets its own params (or the shared frozen `EMPTY_PARAMS` for zero params), so
concurrent in-flight requests cannot observe or corrupt each other's params.

#### Scenario: Concurrent matches do not cross-contaminate params
- **WHEN** many requests with different param values match the same route concurrently
- **THEN** each request observes only its own param values; the only shared object is the frozen `EMPTY_PARAMS`

### Requirement: A miss returns null cleanly and preserves the 404/405 dispatch flow

On no match the match path SHALL return `null` (never a partial or throwing result), so
`createCompiledRoutesMiddleware` sets `ctx.status = 404` and calls `next()`, and `allowedMethods()`
can respond 405. A matched route's slot executor SHALL be compiled lazily through the shared stage
executor and invoked (never re-composed per request).

#### Scenario: An unmatched path yields a clean 404 flow
- **WHEN** no route matches a request
- **THEN** the match returns `null`, the router middleware sets 404 and calls `next()`, and nothing throws out of the match path

#### Scenario: A known path with an unregistered method reaches allowedMethods
- **WHEN** a path is registered for some methods and requested with a different one
- **THEN** the match returns `null` so the 404 is set and `allowedMethods()` can turn it into a 405 with an `Allow` header

#### Scenario: A matched route runs its compiled executor
- **WHEN** a route with a lazily compiled slot executor matches
- **THEN** that executor is invoked from the version-stamped snapshot (the middleware chain is not re-composed per request), identical to today

### Requirement: The findNode walk used by findAllowedMethods is iterative

`findNode` SHALL walk the trie with an explicit stack rather than recursion, so a pathological
segment count on the 405/OPTIONS path cannot overflow the call stack, while producing byte-identical
results (same static > param > wildcard precedence, same first-matching node).

#### Scenario: findAllowedMethods results are unchanged
- **WHEN** `findAllowedMethods` is exercised across a corpus (static, param, wildcard, nested, trailing-slash, method-miss)
- **THEN** the returned method sets are identical to the recursive implementation for every input

#### Scenario: A deep path on the 405/OPTIONS path does not overflow the stack
- **WHEN** a request with a very large number of segments hits the allowed-methods walk (e.g. an OPTIONS or unregistered-method request to a deep path)
- **THEN** `findNode` resolves or returns null without a stack overflow (iterative walk), matching the DoS-safety the match path already has

#### Scenario: Precedence is preserved
- **WHEN** static, param, and wildcard branches could match at a node
- **THEN** the iterative `findNode` selects the same branch order (static > param > wildcard) as the recursive form

### Requirement: The router hot path stays free of the removed deopt patterns (HP-18 guard)

The router match path SHALL remain free of the backtrack `Reflect.deleteProperty` and the
`Object.keys` post-match loop that the P2 rewrite removed; a regression guard MUST fail if either is
reintroduced into the router match source.

#### Scenario: No Reflect.deleteProperty or Object.keys post-loop in the router match path
- **WHEN** the router match sources (`matching.ts` / `match-route.ts`) are checked by the guard
- **THEN** they contain no backtrack `Reflect.deleteProperty` and no `Object.keys`-based post-match param loop

### Requirement: `@All`/`app.all` registers a single any-method route entry
`@All()` (class decorator) and `app.all()` (functional API) SHALL register one route entry that
matches all HTTP methods, rather than one explicit registration per enumerated method.

#### Scenario: `@All` yields a single route-table row
- **WHEN** a route is registered via `@All('/x')` or `app.all('/x', handler)`
- **THEN** `getRoutes()` (or the equivalent route-introspection API) shows exactly one entry for
  that path, not one row per HTTP method

#### Scenario: All HTTP methods still match the registered route
- **WHEN** a request with any standard HTTP method (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`,
  `HEAD`, `OPTIONS`) is made against a path registered via `@All`/`app.all`
- **THEN** the request matches and is handled correctly, identical to before this change

#### Scenario: No existing route-table consumer breaks
- **WHEN** any in-repo consumer of route introspection (e.g. `@nextrush/openapi`'s route
  generation, or class-package diagnostics) processes a route table containing an `@All` route
- **THEN** it correctly handles the single-entry, any-method shape without producing incorrect
  output (this scenario governs the pre-implementation consumer search noted in design.md's Risk
  section)

### Requirement: Router source files stay within the 300-line ceiling
No shipping source file in `@nextrush/router` SHALL exceed 300 lines. Any split performed to
satisfy this SHALL preserve all existing observable behavior, verified by a passing test suite
and an unchanged public-surface snapshot.

#### Scenario: The router package has no over-cap file after the split
- **WHEN** every `.ts` file under `packages/router/src` (excluding test files) is measured
- **THEN** none exceeds 300 lines

#### Scenario: The public API surface is unchanged after the split
- **WHEN** the router package's public-surface snapshot test runs before and after the file
  reorganization
- **THEN** the exported symbol set is identical

#### Scenario: Existing router behavior is unchanged after the split
- **WHEN** the full router package test suite (plus any characterization tests added to cover
  gaps found during the refactor) runs after the split
- **THEN** all tests pass with no behavior change from before the split

### Requirement: Audit-identified internal duplications are resolved or explicitly justified
The internal duplications the router audit identified SHALL be resolved to single sources where
safe, or their retention explicitly justified in a comment, with all observable behavior
preserved.

#### Scenario: EMPTY_PARAMS has a single definition
- **WHEN** `EMPTY_PARAMS` usage across the router package is examined
- **THEN** it is defined once in a shared internal module and imported by both former sites, OR
  its duplication carries an explicit, verified justification (a genuine import cycle)

#### Scenario: Path normalization has a single definition
- **WHEN** the path-normalization logic used by route matching and by allowed-methods lookup is
  examined
- **THEN** it is defined once in a shared helper both call, rather than encoded twice

#### Scenario: A behavior-sensitive dedup is gated on tests
- **WHEN** a duplication whose removal could change observable behavior (e.g. the `hasParams`
  post-match cleanup loop) is considered for removal
- **THEN** it is only removed if the existing test suite — including param-backtracking edge
  cases — proves the removal behavior-preserving; otherwise it is retained with a documented reason

### Requirement: Router documentation and type docs accurately describe the segment-trie algorithm
All documentation and type-level doc comments across `@nextrush/router` and `@nextrush/types`
SHALL accurately describe the segment-trie algorithm the router actually implements, with no
residual "radix tree" claims and no stale structural descriptions that misrepresent the
implementation.

#### Scenario: No residual radix claim remains in router code or types
- **WHEN** `@nextrush/router`'s source and `@nextrush/types`' router types are searched for the
  term "radix" (case-insensitive)
- **THEN** no matches remain except an explicitly historical changelog reference

#### Scenario: The router README does not contradict itself
- **WHEN** `packages/router/README.md` is read end-to-end
- **THEN** it describes the algorithm as a segment trie consistently, with no "Radix Tree
  Algorithm" heading or "the radix tree router provides" claim contradicting its own opening

#### Scenario: The TrieNode.children doc matches the code
- **WHEN** `TrieNode.children`'s doc comment is compared to how the code keys that map
- **THEN** the comment accurately states children are keyed by whole path segment, not "by first
  character"

### Requirement: A published RFC specifies the future radix router package
A published RFC at `docs/RFC/RFC-NEXTRUSH-ROUTER-RADIX.md` SHALL specify the future
`@nextrush/router-radix` package before that package is implemented, following this repo's
RFC-before-implementation discipline for new packages.

#### Scenario: The RFC exists and follows the repo's RFC convention
- **WHEN** the RFC is authored
- **THEN** it exists at `docs/RFC/RFC-NEXTRUSH-ROUTER-RADIX.md`, matching the naming and
  structure of existing RFCs (e.g. `RFC-NEXTRUSH-ADAPTER-CONTRACT.md`)

#### Scenario: The RFC specifies the shared contract and conformance-parity model
- **WHEN** the RFC is reviewed for completeness
- **THEN** it defines the `Router` contract a conformant router must implement, and a
  router-conformance parity harness (modeled on `packages/adapters/conformance`) that runs
  against both the segment-trie and radix routers

#### Scenario: The RFC states honest costs and the default-router positioning
- **WHEN** the RFC's costs/risks section is read
- **THEN** it explicitly addresses the maintenance/bus-factor cost of a second router against a
  single-maintainer project, and states that the segment-trie router remains the default with
  radix opt-in for a stated reason — never a forced choice

#### Scenario: The RFC captures the deferred hot-path optimization as measurement-gated
- **WHEN** the RFC's design-considerations section is read
- **THEN** it records the `Reflect.deleteProperty`/param-materialization consideration as a
  measurement-gated item (settled by benchmark T017), not a committed change

### Requirement: The match-path rewrite is behaviorally identical to the pre-change matcher

A differential harness SHALL confirm the new match path returns results identical to the pre-change
matcher across a broad path corpus covering every edge case above.

#### Scenario: Old-vs-new results match across a broad corpus
- **WHEN** a corpus of paths (static, nested params, backtracking, wildcard incl. empty capture, param+wildcard, cased incl. non-ASCII, percent-encoded incl. `%2F` and malformed, empty/root/repeated-slash, trailing-slash, method-miss, `all()`, mounted/grouped/prefixed) is matched by both the pre-change and post-change matcher
- **THEN** the resolved handler, `params` contents (and their key ownership/prototype), and executor are identical for every input

### Requirement: The match-path optimization is validated by benchmark and coverage gates, with HP-11 park-able

Each trim SHALL ship with allocation evidence and a `--profile full` A/B on its target scenario.
The param-walk rewrite (HP-11) SHALL be reverted/parked if its CPU-pinned A/B does not move Route
Params beyond stddev, while the safer trims remain.

#### Scenario: An allocation micro-benchmark documents the removed garbage
- **WHEN** the router match-path allocation micro-benchmark runs on static and param routes
- **THEN** it shows the `staticKey` string, the duplicate result object, the per-segment tuple arrays, and the `Object.keys` array are no longer allocated

#### Scenario: Response parity is unaffected
- **WHEN** `pnpm bench:validate` runs across all benchmark servers
- **THEN** response bodies and Content-Type remain byte-identical

#### Scenario: The full-profile A/B gates each trim, and HP-11 specifically
- **WHEN** `pnpm bench:compare --profile full` (5 runs, CPU-pinned) is run before/after per trim on Hello World (static) and Route Params (param)
- **THEN** no trim regresses beyond stddev, and HP-11 is kept only if Route Params improves beyond stddev — otherwise it is parked while the other trims stay

#### Scenario: Coverage is maintained and rewritten branches are covered
- **WHEN** the router test suite runs with coverage
- **THEN** per-package line coverage stays at or above 90% and the rewritten match/normalize branches — including the new safety branches — are covered

### Requirement: The context/findNode cleanup is validated by allocation, parity, and coverage gates

Because both trims are cleanup (HP-5 <1%, HP-17 off the throughput path), the change SHALL be
accepted on deterministic allocation evidence, differential parity, and the deep-path safety test
rather than an RPS A/B, and coverage MUST NOT decrease.

#### Scenario: An allocation micro-benchmark confirms the lazy raw saving
- **WHEN** the allocation micro-bench runs on a raw-unread request
- **THEN** it shows the `{ req, res }` wrapper is no longer allocated

#### Scenario: Response parity is unaffected (cleanup)
- **WHEN** `pnpm bench:validate` runs across all benchmark servers
- **THEN** response bodies and Content-Type remain byte-identical

#### Scenario: Coverage is maintained and refactored branches are covered
- **WHEN** the adapter-node and router test suites run with coverage
- **THEN** per-package line coverage stays at or above 90% and the refactored `ctx.raw` and iterative `findNode` branches are covered

### Requirement: Route dispatch forwards route execution without adding an async frame

`createCompiledRoutesMiddleware` (the router's primary standalone dispatch middleware) SHALL forward
the route executor's promise directly rather than wrapping it in an additional `async` frame, while
preserving every observable dispatch semantic. The unified stage executor
(`@nextrush/stage/exec`) SHALL return `RESOLVED_PROMISE` identity for a synchronous
single-handler route and wrap synchronous handler throws into rejected promises. All dispatch
functions SHALL remain valid `Middleware`/executor functions returning `Promise<void>`.

#### Scenario: A matched route runs the compiled executor without an extra async frame
- **WHEN** a request matches a route with a lazily compiled slot executor
- **THEN** `createCompiledRoutesMiddleware` returns the executor's promise directly (no wrapping `async` frame), the executor runs, and the response is produced identically to today

#### Scenario: A synchronous handler is settled without an extra await hop
- **WHEN** a matched no-middleware route's handler is synchronous (e.g. `ctx => ctx.json(...)` returning `undefined`)
- **THEN** the single-handler fast path returns `RESOLVED_PROMISE` identity without the async form's internal `await` microtask hop, and the response is byte-identical to today

#### Scenario: A synchronous throw from a handler becomes a rejected promise
- **WHEN** a matched route's handler throws synchronously (e.g. the `/error` route)
- **THEN** the executor returns a rejected promise (it never throws synchronously out of dispatch), the rejection propagates through `createCompiledRoutesMiddleware` and the composer, and the application error handler produces its response (e.g. 500) — identical to today

#### Scenario: An async handler rejection or returned rejected promise propagates
- **WHEN** a matched route's handler is `async` and rejects, or returns a rejected promise
- **THEN** that rejection propagates unchanged out of the executor and `createCompiledRoutesMiddleware` to the error handler

#### Scenario: A thenable handler return is adopted, not dropped
- **WHEN** a handler returns a non-`Promise` thenable
- **THEN** the executor adopts it (the returned promise settles with the thenable), matching the previous `await handler(...)` behavior — the async work is not dropped

#### Scenario: A non-Error throw is wrapped as an Error
- **WHEN** a handler throws a non-`Error` value (string, number, null, undefined, object)
- **THEN** the rejection is an `Error` whose message equals `String(thrownValue)`, matching today

#### Scenario: A miss sets 404 and forwards next() for the allowedMethods fall-through
- **WHEN** no route matches
- **THEN** `createCompiledRoutesMiddleware` sets `ctx.status = 404` and returns `next()` (or a resolved promise if there is no `next`), so `allowedMethods()`/a 404 handler still runs and can turn a known-path/unregistered-method miss into a 405

#### Scenario: The load-bearing setNext(NOOP_NEXT) still terminates the chain at the handler
- **WHEN** a route handler on a no-middleware route calls `ctx.next()`, in an app whose stack has middleware mounted AFTER the router
- **THEN** `ctx.next()` during handler execution is a safe no-op (the executor's `ctx.setNext(NOOP_NEXT)` is preserved) and does NOT advance into the app-level middleware after the router; once the handler settles the slot is sealed and a later `ctx.next()` rejects with the multiple-`next()` error — identical to today

### Requirement: The dispatch de-async is validated by allocation, parity, and coverage gates

Because the change is behavior-preserving and the end-to-end RPS effect is not measurable on
unpinned hardware, it SHALL be accepted on deterministic allocation reduction + byte-identical
parity + differential-golden equivalence + a quick-profile smoke showing no regression, with the
publishable CPU-pinned A/B deferred. Per-package coverage MUST NOT decrease.

#### Scenario: An allocation micro-benchmark documents the removed async frames
- **WHEN** the dispatch allocation micro-benchmark (`bench:alloc:dispatch`) runs the matched no-middleware path
- **THEN** it shows the two router-layer `async` state machines are no longer allocated per matched request (the flattened path allocates materially less than the pre-change 3-frame path)

#### Scenario: Response parity is unaffected
- **WHEN** `pnpm bench:validate` runs across all benchmark servers
- **THEN** response bodies, statuses, and Content-Type remain byte-identical (including the `/error` route's 500)

#### Scenario: The quick-profile smoke shows no regression
- **WHEN** `pnpm bench:compare:quick` is run before and after on Hello World and Route Params
- **THEN** there is no obvious regression; a clear regression parks the change pending the deferred CPU-pinned `--profile full` A/B

#### Scenario: Coverage is maintained and the changed branches are covered
- **WHEN** the router test suite runs with coverage
- **THEN** per-package line coverage stays at or above 90% and the de-async'd `createCompiledRoutesMiddleware` (match/miss/404) and shared stage executor (void/promise/thenable/throw) branches are covered

### Requirement: Reused internal walk state is never shared across concurrent in-flight matches

If `@nextrush/router`'s tree-walk match path reuses internal scratch state (a frame stack, binding
arrays) across calls to avoid per-call allocation, that reused state SHALL be scoped so that no two
concurrent in-flight `matchRoute()` calls on the same router instance can observe or corrupt each
other's walk progress. The walk SHALL remain fully synchronous end-to-end for this guarantee to
hold; introducing any `await` inside the walk without re-deriving this invariant is a breaking
change to this requirement, not a safe extension.

#### Scenario: Sequential matches reuse state safely

- **WHEN** the same router instance handles two requests one after another, and both use pooled
  internal walk state
- **THEN** the second match's result is unaffected by the first match's params, path, or outcome

#### Scenario: The walk never awaits mid-frame

- **WHEN** the tree-walk match path executes
- **THEN** no frame of the walk suspends on a promise before the match completes — the entire walk
  from entry to a matched or unmatched result runs in one synchronous pass

#### Scenario: A matched request's observable result is unchanged by internal reuse

- **WHEN** a request matches a parameterized route on a router using pooled internal walk state
- **THEN** the returned `RouteMatch`'s `params`, `handler`, `middleware`, and `executor` are
  identical to what an unpooled implementation would return for the same input

### Requirement: Path parameter and wildcard values preserve the request's original case

Values bound from the request path SHALL be extracted from the case-preserved request path, not from
the case-folded string used for matching. Matching SHALL remain case-insensitive by default, and
`ctx.path` SHALL remain the folded canonical matched path. Percent-decoding of a value SHALL NOT be
re-applied here, and a decoded value SHALL NOT be re-segmented.

#### Scenario: A case-sensitive identifier reaches the handler intact

- **WHEN** a case-insensitive router matches `/users/ABC123` against `/users/:id`
- **THEN** `ctx.params.id` is `ABC123` and `ctx.path` is `/users/abc123`

#### Scenario: A wildcard keeps its case and inner slashes

- **WHEN** a case-insensitive router matches `/files/Foo/Bar.TXT` against `/files/*`
- **THEN** `ctx.params['*']` is `Foo/Bar.TXT`

#### Scenario: Percent-encoded uppercase values decode without changing case

- **WHEN** a path parameter is percent-encoded and contains uppercase letters
- **THEN** the decoded value has the same letters and case the encoded form denoted

#### Scenario: Folding that changes a value's length does not shift later bindings

- **WHEN** a path contains a character whose lowercase form has a different length (for example `İ`)
- **THEN** every bound parameter and wildcard value is still correct, because positions and values come
  from the same structure

#### Scenario: A case-sensitive router is unaffected

- **WHEN** a router configured `caseSensitive: true` matches an uppercase path
- **THEN** parameters preserve their case exactly as before this change

#### Scenario: An all-lowercase path allocates no extra string

- **WHEN** a request path contains no uppercase and no non-ASCII uppercase character
- **THEN** the value path is the same string as the matched path, so no additional path string is
  allocated for the request

#### Scenario: A mounted router preserves case through the mount prefix

- **WHEN** a router is mounted at `/API` and a request for `/API/Users/ABC` matches `/Users/:name`
- **THEN** the bound value is `ABC`

### Requirement: Route dispatch settles a matched handler's returned value into the response

When a matched route handler resolves to a defined value and no response has been committed, the
dispatcher SHALL settle that value into the response: `Response` as its status, headers and body;
`Uint8Array`/`ArrayBuffer`/readable stream as a binary or streamed body; `string` as text; array
and plain object as JSON; `null` as JSON `null`; other primitives as their string form. A resolved
thenable MUST be awaited before settlement.

#### Scenario: An array return becomes a JSON array

- **WHEN** a handler returns `[{ id: 1 }, { id: 2 }]` (or a promise resolving to it)
- **THEN** the response is `200` with `Content-Type: application/json` and the JSON array as body

#### Scenario: An object return becomes JSON

- **WHEN** a handler returns `{ ok: true }`
- **THEN** the response is `200` with `Content-Type: application/json` and body `{"ok":true}`

#### Scenario: A string return becomes a text body

- **WHEN** a handler returns `'hello'`
- **THEN** the response is `200` with a text content type and body `hello`

#### Scenario: Binary and stream returns are forwarded unchanged

- **WHEN** a handler returns a `Uint8Array`, an `ArrayBuffer`, a Web `ReadableStream`, or a Node
  readable stream
- **THEN** the response carries those bytes (or stream) with a binary content type, not a JSON
  object built from the value

#### Scenario: A returned Response is adopted

- **WHEN** a handler returns `Response.json(rows)` (or any `Response`)
- **THEN** the response status, headers (including every `Set-Cookie` value) and body are the
  ones the returned `Response` carries

#### Scenario: Primitive and null returns settle predictably

- **WHEN** a handler returns `null`, a number, or a boolean
- **THEN** `null` is sent as JSON `null`, and the number or boolean is sent as its string form

#### Scenario: A committed response wins over a return value

- **WHEN** a handler calls `ctx.json(...)`, `ctx.send(...)`, or redirects, and then returns a
  different value
- **THEN** the response the handler committed is sent and the returned value is ignored

#### Scenario: Middleware returns are not settled

- **WHEN** an application-level or route-level middleware returns a defined value
- **THEN** no response is produced from that middleware value; only the matched route handler's
  resolved value settles the response

#### Scenario: A handler that returns nothing is unchanged

- **WHEN** a handler returns `undefined` (the documented `void` contract)
- **THEN** no body is produced by settlement, an empty `200`/explicit status still answers as
  before, and dispatch stays on its synchronous fast path with no added microtask

#### Scenario: Settlement is identical across adapters

- **WHEN** the same returned-value handlers run through the Node, Bun, Deno, Edge, and Next.js
  adapter entry points
- **THEN** status, headers and body are byte-identical, and the Next.js result is confirmed over a
  real `next build` + `next start` server, not only in-process

### Requirement: Class-controller execution settles returned values with the same rules

A class controller method's returned value SHALL settle through the same value table as a route
handler's return. A non-plain object (`Response`, typed array, ArrayBuffer, readable stream) MUST
NOT be JSON-serialized as `{}` or as a digit-keyed object, and a response the method already
committed MUST win over its return value.

#### Scenario: A controller returning a Response preserves it

- **WHEN** a controller method returns `Response.json([{ id: 1 }])`
- **THEN** the client receives the JSON array, not `{}`, with the returned status and headers

#### Scenario: A controller returning bytes preserves the bytes

- **WHEN** a controller method returns a `Uint8Array` or an `ArrayBuffer`
- **THEN** the response body is those bytes with a binary content type, not a JSON digit map

#### Scenario: A controller returning a stream streams it

- **WHEN** a controller method returns a Web `ReadableStream` or a Node readable
- **THEN** the response streams that data, not an empty JSON object

#### Scenario: A controller's committed response wins

- **WHEN** a controller method calls `ctx.json(...)` (or otherwise commits) and also returns a
  value
- **THEN** the committed response is sent and the returned value is ignored

#### Scenario: Plain controller returns are unchanged

- **WHEN** a controller method returns an array, a plain object, a string, `null`, or `undefined`
- **THEN** the response matches today's behavior for those value kinds

### Requirement: Multi-Prefix Router Mounting

`Application.prototype.route` and `Router.prototype.mount` SHALL accept either a single path prefix string or a readonly array of path prefix strings (e.g. `['/api', '/v1']`). When an array of prefixes is provided, the target router SHALL be mounted under each specified prefix, allowing identical route handling across multiple URI prefixes without route duplication.

#### Scenario: Mounting a router across multiple path prefixes
- **WHEN** `app.route(['/api', '/v1'], router)` or `parentRouter.mount(['/api', '/v1'], subRouter)` is called
- **THEN** requests targeting `/api/*` and `/v1/*` match the mounted router's routes with identical parameter extraction and middleware execution

#### Scenario: Prefix normalization and deduplication
- **WHEN** a prefix array contains duplicate prefixes, consecutive slashes, or trailing slashes (e.g. `['/api', '//api/', '/v1/']`)
- **THEN** prefixes are normalized to leading-slash single-slash format without trailing slash, deduplicated, and mounted exactly once per distinct prefix

#### Scenario: Invalid prefix array validation
- **WHEN** `app.route` or `router.mount` is called with an empty array `[]` or an array containing non-string or empty elements
- **THEN** it immediately throws an error rejecting the invalid prefix configuration

### Requirement: First-class HTTP `QUERY` route registration and DOD/trie dispatch

`@nextrush/router` SHALL support `router.query(path, ...entries)` (and `group.query(...)`), `router.route('QUERY', ...)`, and `router.all(...)` matching `QUERY`, dispatching both static and parametric/wildcard `QUERY` routes through the DOD table (`methodId = 9`, `byMethod` length 10) without auto-registering `HEAD` and without regressing `GET`/`POST` dispatch paths.

#### Scenario: Parametric `QUERY` routes dispatch via the DOD table
- **WHEN** `router.query('/tenants/:tenantId/search', handler)` is registered with no wildcard fallback and `/tenants/acme/search` is requested with method `QUERY`
- **THEN** the route matches with `params.tenantId === 'acme'` and executes `handler`

#### Scenario: `router.query()` never auto-registers `HEAD`
- **WHEN** `router.query('/search', handler)` is registered and no `HEAD` or `GET` route exists on `/search`
- **THEN** `router.match('HEAD', '/search')` returns `null`

#### Scenario: `307` and `308` redirects include `QUERY`
- **WHEN** `router.redirect('/old-search', '/new-search', 307)` or `308` is registered
- **THEN** a `QUERY` request to `/old-search` matches the redirect handler

### Requirement: `Accept-Query` discovery and `415 Unsupported Media Type` enforcement

When a route declares `RouteMetadata.acceptQuery`, `allowedMethods()` SHALL emit the `Accept-Query` response header on `OPTIONS` and `405 Method Not Allowed` responses. The `acceptQuery(mediaTypes)` middleware SHALL attach `acceptQuery` route metadata, set `Accept-Query`, and reject `QUERY` requests whose `Content-Type` does not match any declared media type with `415 Unsupported Media Type` and the `Accept-Query` header.

#### Scenario: `OPTIONS` and `405` responses emit `Accept-Query` when declared
- **WHEN** `QUERY /search` declares `acceptQuery: ['application/json', 'application/graphql']`
- **THEN** `OPTIONS /search` and `POST /search` (`405`) via `allowedMethods()` include `Allow` containing `QUERY` and `Accept-Query: application/json, application/graphql`

#### Scenario: Unsupported `Content-Type` on `QUERY` fails closed with `415`
- **WHEN** a `QUERY` request with `Content-Type: text/plain` reaches a route guarded by `acceptQuery(['application/json'])`
- **THEN** the response status is `415` and `Accept-Query` is set to `application/json`

### Requirement: Dense routeId and routePattern metadata on matched routes
`@nextrush/router` SHALL assign a dense `uint16` `routeId` (`0 = UNMATCHED`, `1 = DYNAMIC_OVERFLOW`, `2..65534` registered `(method, routePattern)` pairs) and `routePattern` string to every compiled `HandlerEntry` via `packages/router/src/route-id.ts` (`<= 100 LOC`), reusing `autoHead` IDs on explicit `HEAD` replacement, remapping `routeIdOffset` on mounted sub-routers, resetting cleanly on `Router.reset()`, and emitting `observer?.onRouteMatched` only when a request telemetry token is present.

#### Scenario: Matched route and unmatched 404 route telemetry metadata
- **GIVEN** a router with `GET /users/:id` and a mounted sub-router at `/v1` with `QUERY /invoices/search`
- **WHEN** requests match `/users/42`, `/v1/invoices/search`, and an unknown `/wp-login.php`
- **THEN** the router SHALL supply distinct non-zero `routeId`s with `'/users/:id'` and `'/v1/invoices/search'` for the matched routes and `routeId = 0` (`UNMATCHED`) for `/wp-login.php` with zero per-request string allocation

### Requirement: Dense route identifier matching without match-wrapper allocation and non-decoding dot-segment safety

A compiled router matcher SHALL expose a dense route identifier match operation taking an HTTP method, a pre-stripped query-free path, and a context without allocating an intermediate `{ route, params }` match-wrapper object. It MUST bind params onto `ctx.params`, return a dense route ID (`>= 2`), `-1` on miss, `-2` on dot-segment rejection, or `-3` on sentinel/overflow fallback, and MUST NOT percent-decode the path before dot-segment inspection.

#### Scenario: Case-insensitive parametric route with encoded slash and repeated slashes binds original casing without path re-segmentation
- **GIVEN** a case-insensitive, non-strict compiled matcher with route `GET /tenants/:tenantId/files/:name`
- **WHEN** an incoming request arrives with query-free path `//Tenants/AcmeCorp/Files/report%2F2026.pdf/`
- **THEN** the identifier match returns the route's dense identifier (`>= 2`), updates `ctx.path` to `/tenants/acmecorp/files/report%2f2026.pdf`, preserves `ctx.originalPath` as `//Tenants/AcmeCorp/Files/report%2F2026.pdf/`, and binds `ctx.params.tenantId === 'AcmeCorp'` and `ctx.params.name === 'report/2026.pdf'` without splitting `%2F` into an extra segment

#### Scenario: Encoded dot-segment traversal is rejected with `-2` before route matching on raw-target runtimes
- **GIVEN** a compiled matcher with `GET /admin/secret` and `GET /files/*` registered
- **WHEN** an attacker sends a request whose raw query-free path is `/files/%2e%2e/admin/secret` or `/files/../admin/secret`
- **THEN** the identifier match returns `-2` without decoding the path prior to dot-segment inspection, binds no route handler, and causes dispatch to terminate the chain immediately with `400 Bad Request` so `/admin/secret` is never invoked

#### Scenario: Clean canonical static or parametric path avoids redundant path mutation
- **GIVEN** a compiled matcher with `GET /users/:id` and a request arriving with clean canonical path `/users/42`
- **WHEN** the identifier match executes
- **THEN** it returns the dense route identifier (`>= 2`), leaves `ctx.path` strictly equal to `/users/42`, and binds `ctx.params.id === '42'` without allocating an intermediate route-match wrapper object

### Requirement: Dense route identifier sentinel safety and overflow fallback

Dense route identifier lookup tables MUST reserve sentinel identifiers `0` (unmatched) and `1` (overflow beyond the dense identifier cap) as permanently unindexed slots. Whenever a matched route carries either sentinel identifier, the identifier-based match operation SHALL return `-3` rather than returning the raw sentinel integer, forcing the caller onto the safe route-object fallback so no overflow route can overwrite or alias another route's execution slot.

#### Scenario: Overflow routes beyond the dense identifier cap never collide in dense dispatch slots
- **GIVEN** an application whose registered routes exceed the dense route identifier ceiling (`> 65,533` routes), causing routes `65,534` (`GET /overflow/alpha`) and `65,535` (`GET /overflow/beta`) to receive the overflow sentinel identifier `1`
- **WHEN** requests arrive for both `GET /overflow/alpha` and `GET /overflow/beta`
- **THEN** the identifier match returns `-3` for both requests (never `1`), the dense slot array leaves indices `0` and `1` unassigned, and the fallback dispatches `/overflow/alpha` exclusively to alpha's handler and `/overflow/beta` exclusively to beta's handler

#### Scenario: Unmatched sentinel identifier never resolves to a handler slot
- **GIVEN** a route entry carrying the unmatched sentinel identifier `0`
- **WHEN** identifier-based matching encounters that entry
- **THEN** it returns `-3` rather than `0`, preventing any accidental dispatch against slot `0`

### Requirement: Static route key export preserves exact router canonicalization and alias semantics

A compiled router matcher SHALL expose an iteration surface for its registered static route keys and a flag indicating whether any registered static route requires canonicalization safety checks, so compiled dispatch tables inherit the router's exact `caseSensitive`, `strict`, `autoHead`, and percent-encoded URI alias rules without re-implementing canonicalization logic.

#### Scenario: Static key export reflects case-folding, trailing-slash, auto-HEAD, and URI-alias registration options identically
- **GIVEN** a router configured with `caseSensitive: false`, `strict: false`, and `autoHead: true` registering `GET /caf%C3%A9/menu` and `GET /Health`
- **WHEN** a compiled dispatch plan populates its static lookup tables from the matcher's static key export and serves `HEAD /health`, `GET /health/`, and `GET /caf%C3%A9/menu`
- **THEN** every request resolves to the exact same route identifier and observable response as the router's canonical matcher, with zero duplicated canonicalization rules in core

### Requirement: Standalone router middleware executes through unified compiled matching with live mutation invalidation

Standalone `Router.routes()` SHALL dispatch requests through the router's compiled matcher and unified stage executor, lazily caching its compiled dispatch snapshot and invalidating it whenever routes, redirects, groups, mounts, middleware, or `reset()` mutate the router before sealing. When optional dense-identifier matching is omitted, dispatch MUST fall back cleanly to `match()`.

#### Scenario: Mutations performed after calling `Router.routes()` and before `seal()` never serve a stale snapshot
- **GIVEN** a standalone `Router` with `GET /initial` registered where the caller captures `const mw = router.routes()` before further configuration
- **WHEN** the caller subsequently registers `POST /added`, `router.all('/any', handler)`, `router.redirect('/legacy', '/initial', 301)`, a grouped route `router.group('/grp', ...)`, a router-level guard via `router.use(guardMw)`, and a mounted sub-router `router.mount('/sub', child)` before invoking `mw`
- **THEN** requests sent through the previously captured `mw` match every newly registered, redirected, grouped, and mounted route, execute `guardMw` in registration order, and return the expected `200`/`301` responses rather than `404` or skipping `guardMw`

#### Scenario: `Router.reset()` drops cached dispatch state and prevents stale routes from matching
- **GIVEN** a standalone `Router` whose `router.routes()` middleware has already served `200` for `GET /old`
- **WHEN** the caller invokes `router.reset()`, registers `GET /fresh`, and sends requests for both `GET /old` and `GET /fresh` through the same `routes()` middleware
- **THEN** `GET /old` returns `404` with no stale handler invocation and `GET /fresh` returns `200` from the new handler

#### Scenario: Custom compiled matcher omitting optional dense-identifier matching falls back cleanly
- **GIVEN** a standalone dispatch configuration backed by a compiled matcher that implements `match()` and `findAllowed()` but omits optional dense-identifier lookup
- **WHEN** a request arrives for a parametric route `GET /items/:id`
- **THEN** dispatch falls back to `match()` without throwing, binds `ctx.params.id`, executes the route's middleware and handler, and returns the exact expected status and payload

### Requirement: Standalone router dispatch preserves multi-router chaining, `allowedMethods()`, sticky-`404` recovery, and mounted-prefix semantics

Standalone `Router.routes()` MUST preserve miss-chaining, sticky route-miss `404` recovery, `allowedMethods()` (`405`, `Allow`, `OPTIONS`, `Accept-Query`), dot-segment `400` rejection, encoded-slash and constrained parameters, overflow route-ID isolation, auto-`HEAD`, concurrent double-`next()` isolation, standalone telemetry route notification, and mounted-prefix vs `prefix`-option `ctx.path` semantics.

#### Scenario: Chained standalone routers with `allowedMethods()` recover sticky `404` on downstream match and emit `405`/`OPTIONS`/`Accept-Query`
- **GIVEN** an application mounting `app.use(routerA.routes()).use(routerB.routes()).use(routerA.allowedMethods())`, where `routerA` defines `GET /orders` and `QUERY /search` (`acceptQuery: ['application/json']`) and `routerB` defines `GET /health`
- **WHEN** requests arrive for `GET /health`, `POST /orders`, and `OPTIONS /search`
- **THEN** `GET /health` misses `routerA`, resets the route-miss `404` status to `200`, and returns `200` from `routerB`; `POST /orders` misses both routers and returns `405` with `Allow: GET, HEAD`; and `OPTIONS /search` returns `200` with `Allow` including `QUERY` and `Accept-Query: application/json`

#### Scenario: Mounted sub-routers strip and restore `ctx.path` across all exit paths while `prefix`-option routers do not strip
- **GIVEN** a parent router mounting `parent.mount('/api', child)` (with a nested mount `/v1` inside `child`), a separate `createRouter({ prefix: '/prefixed' })` registering `GET /items`, and an app mounting `app.use(parent.routes())`
- **WHEN** requests hit mounted routes whose handlers exit via (a) synchronous return, (b) asynchronous promise resolution, (c) synchronous throw, and (d) asynchronous rejection, plus `GET /prefixed/items`
- **THEN** every mounted child handler observes `ctx.path` stripped of its mount prefix (or `'/'` at mount root) and outer middleware always observes the original `ctx.path` restored on all four exit paths, while the `prefix`-option handler observes `/prefixed/items` unstripped

#### Scenario: Hostile paths, constrained params, overflow route IDs, auto-`HEAD`, concurrent double-`next()`, and standalone telemetry behave identically to compiled app dispatch
- **GIVEN** a standalone router with `GET /files/*`, `GET /admin/secret`, `GET /users/:id<int>`, `GET /docs/:name`, auto-`HEAD` enabled, an active telemetry carrier on the request context, and a handler that calls `next()` twice on a specific trigger path
- **WHEN** requests arrive for `/files/../admin/secret`, `/files/%2e%2e/admin/secret`, `GET /users/not-an-int`, `GET /docs/a%2Fb`, `HEAD /users/42`, two overflow routes beyond the dense route-ID ceiling, and concurrent requests where only one triggers double-`next()`
- **THEN** dot-segment requests terminate immediately with `400` without invoking `/admin/secret`; `/users/not-an-int` misses with `404`; `ctx.params.name` decodes to `'a/b'` without re-segmentation; `HEAD /users/42` dispatches via `GET`'s route; both overflow routes reach their distinct handlers without slot collision; only the double-`next()` request rejects with the multiple-`next()` error while its concurrent sibling succeeds with `200`; and matched routes emit `onRouteMatched` to the telemetry carrier without requiring `Application`

### Requirement: Route registration and `Router.match()` avoid eager executor closures
Route registration SHALL NOT eagerly compile a route executor closure during route insertion, and `Router.match()` SHALL return a lightweight `RouteMatch` (`handler`, `params`, `middleware`, `routeId`, `routePattern`) while `router.routes()` and `router.compileMatcher()` share the unified stage executor.

#### Scenario: `Router.match()` and `router.compileMatcher()` agree on matched routes and params
- **GIVEN** a router with `autoHead: true`, router middleware `mw`, and `GET /items` registered
- **WHEN** a consumer calls `router.match('GET', '/items')`, `router.match('HEAD', '/items')`, and `router.compileMatcher().match('GET', '/items')`
- **THEN** both surfaces return matching route patterns and params, and `router.routes()` runs `mw`, executes the handler, and settles returned values identically

#### Scenario: Adding router middleware or resetting invalidates compiled matchers
- **GIVEN** a router where `router.compileMatcher()` and `router.match('GET', '/ping')` have been called
- **WHEN** the caller registers `router.use(authGuard)` and later calls `router.reset()`
- **THEN** `router.routes()` executes `authGuard` before the handler, and after `reset()` `router.match('GET', '/ping')` returns `null`

### Requirement: Router exposes O(1) matching options, child-router tracking, and `MountDelta` without invoking `compileRoutes()`
`Router` SHALL expose O(1) `matchingOptions` (preserving HTTP `router.options(path, ...)` verb method) and `childRouters` without invoking `compileRoutes()`, return `MountDelta` from `copyRoutes()`/`mount()`, move `[INSPECT_PROVIDER]` and `captureSourceOrigin()` to `@nextrush/router/ax` without altering matching semantics, and decouple `accept-query.ts` from default route registration.

#### Scenario: Mounting 50 child routers executes zero `compileRoutes()` calls during `app.route()` and preserves exact `caseSensitive`/`strict`/`decode` semantics
- **GIVEN** a root `Application` with `caseSensitive: true, strict: true` and 50 child routers (10 routes each), including one child router with differing options (`strict: false`)
- **WHEN** all 50 child routers are mounted via `app.route(...)` and `app.ready()` / `app.compile()` completes
- **THEN** `app.route()` executes `0` `compileRoutes()` calls (using `Router.matchingOptions` and `MountDelta`), `app.ready()` seals child routers via `childRouters` without invoking `compileRoutes()` per child, `compileApp()` compiles routes at most once, and both matching-option and differing-option (`unbaked-mount`) routers behave identically to prior routing semantics

#### Scenario: Plain `GET /` application does not pull `acceptQuery` or `Router[INSPECT_PROVIDER]` into its default bundle while `@nextrush/router/ax` preserves full introspection
- **GIVEN** a plain application using `createRouter()` without `acceptQuery()` and an AX consumer importing `@nextrush/router/ax`
- **WHEN** the plain app is bundled and the AX consumer inspects the router
- **THEN** `accept-query.ts` and `captureSourceOrigin()` are absent from the plain bundle, while `@nextrush/router/ax` still reports complete route, mount, and group inspection data

### Requirement: `@nextrush/router` uses one production compiled trie preserving all invariants within the measured `router-leaf` budget
`@nextrush/router` SHALL consolidate its overlapping lookup/dispatch stack (`dod-table`, `walk-pool`, `find-node`, `match-route`, `dispatch`) into one iterative production compiled trie (`compiled-trie.ts`) preserving 100% route precedence, parameter constraint, wildcard, auto-HEAD, deep-route safety, and dot-segment rejection invariants within the enforced `router-leaf` budget (`<= 66.6 kB` minified / `<= 22.5 kB` gzip; measured post-Wave-4 `64.8 kB` min / `21.9 kB` gzip, reflecting the `~31–35 kB` non-matcher contract floor).

#### Scenario: Consolidated single-trie router passes all existing fuzz, DoS, precedence, constraint, and auto-HEAD suites within budget
- **GIVEN** the consolidated single-trie router compiled with `esbuild --bundle --minify`
- **WHEN** the full `@nextrush/router` test suite, seeded differential precedence tests, deep-route compilation (`12,000` segments), and `N=1000` cold-build benchmark execute
- **THEN** `router-leaf` stays `<= 66.6 kB` minified (excluding cold `./ax` and `accept-query`), 100% of existing router and conformance tests pass, 2-param/wildcard throughput stays within `<= 1.05×` of the prior `dod-table` baseline, and `N=1000` route-table cold build stays `<= 12 ms` on Node and Bun

### Requirement: Sibling mount middleware isolation across root child mounts and composition forms
Middleware registered via `childRouter.use(...)` SHALL apply exclusively to routes owned by `childRouter` (and its descendants) and MUST NOT leak onto sibling routes registered directly on the parent router or mounted on sibling routers, regardless of mount prefix (`"/"` vs named prefix), registration order, nested mounting, `router.group()`, or unbaked custom-router fallback.

#### Scenario: Public `/health` sibling stays unauthenticated across all six root-mount composition permutations
- **GIVEN** an application composed via `toFetchHandler(app)` across six permutations pairing a public `/health` route with a `protectedApi` carrying `protectedApi.use(authMiddleware)`:
  1. `api.mount('/health', health); api.mount('/', protectedApi); app.route('/api', api);`
  2. `api.get('/health', handler); api.mount('/', protectedApi); app.route('/api', api);`
  3. Reverse registration order: `api.mount('/', protectedApi)` registered before `api.mount('/health', health)`
  4. Nested child mount: `protectedApi.mount('/students', students)` inside `api.mount('/', protectedApi)` alongside `api.mount('/health', health)`
  5. Direct app mounts: `app.route('/api/health', health); app.route('/api', protectedApi);`
  6. `router.group()` and unbaked fallback custom router (`routes()`) composition
- **WHEN** unauthenticated clients send `GET /api/health` and `GET /api/students` (and authenticated clients send `GET /api/students`)
- **THEN** in every permutation, `GET /api/health` returns `200` with `authMiddleware` invocation count `0`, unauthenticated `GET /api/students` returns `401` with `authMiddleware` invoked once, and authenticated `GET /api/students` returns `200`.

#### Scenario: Parent-level middleware still applies to both siblings while child middleware remains isolated
- **GIVEN** a parent router `api` with `api.use(requestTagMiddleware)` mounting both `health` at `'/health'` and `protectedApi` (with `protectedApi.use(authMiddleware)`) at `'/'`
- **WHEN** an unauthenticated client requests `GET /api/health` and `GET /api/students`
- **THEN** `requestTagMiddleware` runs on both routes, whereas `authMiddleware` runs ONLY on `/api/students` and never on `/api/health`.
