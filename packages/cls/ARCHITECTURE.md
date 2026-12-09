# @nextrush/cls Architecture

`@nextrush/cls` isolates ambient per-request metadata behind a tiny, prototype-safe wrapper over `node:async_hooks` (`AsyncLocalStorage`) while keeping zero hard runtime package dependencies.

## Package Dependency & L2 Boundary

- Runtime `dependencies`: none. `CLS_STORE` is `Symbol('@nextrush/cls/CLS_STORE')` typed with `import type { Token } from '@nextrush/di'`.
- `@nextrush/di` and `@nextrush/class` are optional peer dependencies (`peerDependenciesMeta.*.optional = true`).
- Functional apps importing `nextrush/cls` load only `@nextrush/cls` (`~14.8 kB` built ESM), avoiding `@nextrush/di` and `@nextrush/class` cold-start cost.
- `createClsDecorator(store)` bridges lazily via `Symbol.for('@nextrush/class/createParamDecorator')` populated by `@nextrush/class` on load, throwing `ClsError` (`CLS_CLASS_UNAVAILABLE`) if `@nextrush/class` is absent when decorating.

## Request Lifecycle and Storage Modes

```mermaid
flowchart LR
  Req["Incoming Request"] --> Skip{"options.skip?.(ctx)?"}
  Skip -- "yes" --> Bypass["next() outside ALS"]
  Skip -- "no" --> Mode{"createClsStore mode"}
  Mode -- "default (dynamic)" --> Dyn["cloneIntoNullRecord -> ClsNullRecord"]
  Mode -- "{ keys } (slotted)" --> Slotted["emptySlotsTemplate.slice() + SlottedScope"]
  Dyn --> ALS["als.run(backing, next)"]
  Slotted --> ALS
  ALS --> Read["store.accessor() / store.current() / store.get()"]
```

### 1. Dynamic Mode (`ClsNullRecord`)

- `ClsNullRecord` has `Object.setPrototypeOf(ClsNullRecord.prototype, null)` and `delete ClsNullRecord.prototype.constructor`.
- Prototype keys (`__proto__`, `constructor`, `prototype`, `toString`, `hasOwnProperty`) cannot leak `Object.prototype` members and are stored safely as own data properties (`Object.hasOwn(rec, key)`).
- Engine capability selection at module boot (`PREFER_OBJECT_ASSIGN = typeof globalThis.Bun === 'undefined'`) uses `Object.assign(new ClsNullRecord(), initial)` on V8 (Node/Deno) and `Object.keys` + enumerable `Object.getOwnPropertySymbols` on JavaScriptCore (Bun).

### 2. Slotted Mode (`{ keys }`)

- Deduplicates declared keys at store construction into a dense `PACKED_ELEMENTS` template array `[UNSET, ..., undefined]` whose final element holds an optional lazy overflow `ClsNullRecord`.
- Allocates per-request storage via `emptySlotsTemplate.slice()`.
- Uses an internal `UNSET` sentinel symbol so `has(key)` accurately reports `true` when explicit `undefined` is stored, supports arbitrary key counts (`> 32` keys), and preserves single-write updates (`slots[idx] = value`).
- `store.accessor(key)` binds directly to the integer slot index `idx` for declared keys, avoiding `Map` hashing per read/write.
- `store.current()` binds a `ClsView<T>` to a single `als.getStore()` result for multi-access handlers/services.

### 3. Middleware Specialization

- `internalOps` (`WeakMap<ClsStore, InternalStoreOps>`) exposes direct `runEmpty(next)`, `runDirect(initial, next)`, and `runWithWriter(fill, ctx, next)` entry points to `clsMiddleware` and `clsMiddleware.slotted`, while falling back cleanly to public `store.run` for third-party mock stores.
- Passing `next` directly into `als.run(..., next)` avoids per-request wrapper closures; `clsMiddleware.slotted` uses a single-method monomorphic `SlottedScope` class instead of allocating temporary setup objects.

## Invariants

- Caller-owned `initial` passed to `store.run(initial, fn)` is never mutated, and post-call mutations on `initial` do not affect active stores.
- `store.all()` returns a plain snapshot object (`Object.defineProperty` guarded for `'__proto__'`) when inside `run()`, and `undefined` outside any active context.
- Every exported API returns the same value and error `.code` across Node, Bun, and Deno.
