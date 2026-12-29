# @nextrush/ax

## 1.0.0-beta.1

### Minor Changes

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add DX/AX scale, input-guard, and agentic-safety improvements:
  
  - `@nextrush/stage-meta`: add `forwardStageMeta(source, target)` to propagate stage metadata symbols and wrapped origins without overwriting target metadata.
  - `@nextrush/validation`: add `'headers'` validation target (`validated.headers(ctx)`), `ValidationTarget`, `RequestSchemas`, `InferValidated<S>`, and `validatedHandler(schemas, handler, options?)`.
  - `@nextrush/core` / `nextrush`: add `createGuard(check, options?)` with sync fast-path and `ENFORCES_AUTHN | ENFORCES_AUTHZ` defaults; update `peer-guard` install command detection to prefer `npm_config_user_agent`.
  - `@nextrush/ax`: add `WeakMap` sealed-model cache (`{ fresh?: boolean }`), `AX_INVALID_INPUT` input guards, top-K `explain()` candidates on miss, grouped/summary `doctor()` (`nextrush.doctor.v2`), scoped/paginated `inspect()`, `doctor({ baseline, failOn })` ratchet with `doctorFingerprint()`, `diffModels()`, `matrix()`, `effectNames` on `model.routes`, pinpointed `NR_SEC_OPAQUE_GUARD` diagnostics, and `readOnly`/`blockMethods`/`redactPatterns` on `trace()` and `batch()`.

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/core@5.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/runtime@5.0.0-beta.1
  - @nextrush/stage@1.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1
  - @nextrush/schema@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/core@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/runtime@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/schema@1.0.0-beta.0
  - @nextrush/stage@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0
