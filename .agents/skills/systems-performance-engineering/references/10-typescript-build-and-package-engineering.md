# TypeScript Build, Module Graph, and Package Engineering

This reference covers performance that occurs before a request reaches the framework. Keep compile-time, package-install, bundle, module-evaluation, startup and per-request costs separate.

## 1. TypeScript is a source/type system, not the runtime

TypeScript types are generally erased from emitted JavaScript. Runtime validation, schema parsing, decorators/metadata (where configured), code generation and compiler transforms can still create runtime work. Never assume a TypeScript annotation validates data at runtime or produces a specific machine representation.

Inspect the actual toolchain: TypeScript version, `tsconfig` inheritance, target/module settings, bundler/transpiler, plugins, transforms, minifier, package manager, runtime and production build command. Development execution may differ substantially from the shipped artifact.

## 2. Build and artifact dimensions

Measure relevant phases separately:
- Dependency installation/resolution when it is part of developer/CI experience.
- Type checking.
- Compilation/transformation.
- Bundling/minification/tree shaking.
- Declaration generation.
- Test/build startup.
- Artifact size and dependency composition.
- Runtime module resolution, loading and evaluation.

Do not call a smaller source tree a smaller runtime artifact. Inspect produced files, source maps, package contents and dependency graph.

## 3. ESM, CommonJS, and package exports

Inspect `package.json` fields and conditions such as `exports`, `imports`, `type`, `main`, `module`, `types` and supported runtime conditions. Verify the exact resolution path for each consumer and runtime. Dual ESM/CJS output can increase build and maintenance complexity; conditional exports can expose different code paths. Check that package entrypoints, type declarations and runtime files agree.

Avoid importing optional/heavy features through a root barrel when that forces evaluation or inclusion for consumers who do not use them. But do not assume every barrel prevents tree shaking: bundler, side-effect metadata, module format and import graph determine the result.

## 4. Tree shaking and side effects

Tree shaking can remove unused code only when the toolchain can prove it is safe. Top-level registration, polyfills, global mutations, dynamic imports, CommonJS boundaries and incorrectly declared side effects can prevent removal or break behavior if marked incorrectly.

Inspect:
- Actual production bundle/package composition.
- Module evaluation side effects.
- Dynamic import boundaries.
- Optional dependencies.
- `sideEffects` metadata correctness.
- Duplicate versions of dependencies.
- Code included by each public entrypoint.

Never mark a package side-effect-free merely to improve bundle numbers. Verify behavior for every supported entrypoint.

## 5. Startup and import-time work

Module count alone is not a sufficient startup metric. A few modules can perform expensive initialization; many tiny modules may be cheap or cached. Measure fresh-process startup and first-use phases. Inspect import-time work such as schema compilation, regex construction, route registration, filesystem access, environment discovery, crypto initialization and global singleton creation.

Moving work to startup can increase startup latency and memory, and may change error timing. Lazy loading can reduce startup work but increase first-use latency and introduce races or failure paths. Choose based on the actual product objective.

## 6. Package and dependency hygiene

Check dependency count, duplicate versions, optional versus required dependencies, native/platform-specific packages, dynamic loading, transitive license/security constraints, and whether public entrypoints accidentally expose internal dependencies. A dependency removal may improve artifact size or startup but can increase maintenance burden; record why it is justified.

Avoid adding a package for a trivial helper without comparing reliability, bundle/build impact, API compatibility and maintenance. Conversely, do not reimplement a complex standard capability without a strong reason.

## 7. Validation matrix

For each supported package target, validate:
- Correct entrypoint and module format.
- Runtime import/require behavior where supported.
- Type declaration resolution.
- Tree-shaken consumer fixture.
- Optional feature not imported when unused, where promised.
- No accidental environment-specific globals in portable core.
- Production artifact and cold-start behavior.

Keep performance tests separate from type-check/build correctness tests. Record the exact build command actually used.
