import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  checkV5InvariantsInSource,
  findDuplicateSymbolForKeys,
  scanDistForNodeImports,
  validateRepoV5Invariants,
} from '../validate-v5-invariants';

describe('validate-v5-invariants', () => {
  it('rejects @deprecated tags in non-test source files', () => {
    const violations = checkV5InvariantsInSource(
      'packages/core/src/example.ts',
      '/** @deprecated Use newFn */\nexport function oldFn() {}'
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('no-deprecated-tag');
  });

  it('rejects no-deprecated lint suppressions across packages', () => {
    const violations = checkV5InvariantsInSource(
      'packages/adapters/edge/src/__tests__/legacy.test.ts',
      '// oxlint-disable-next-line typescript/no-deprecated\ncreateHandler();'
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('no-deprecated-disable');
  });

  it('rejects unauthorized inline Symbol.for() outside canonical owner allowlist', () => {
    const violations = checkV5InvariantsInSource(
      'packages/middleware/cors/src/errors.ts',
      "const BRAND = Symbol.for('nextrush.error.v1');"
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('symbol-for-owner');
  });

  it('rejects node:* imports in portable packages', () => {
    const violations = checkV5InvariantsInSource(
      'packages/router/src/bad.ts',
      "import { readFile } from 'node:fs/promises';",
      { checkPortableNodeImport: true }
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('l1-node-import');
  });

  it('rejects bare Node built-in imports and unguarded process/Buffer globals in portable packages', () => {
    const bareImport = checkV5InvariantsInSource(
      'packages/router/src/bad-bare.ts',
      "import fs from 'fs';",
      { checkPortableNodeImport: true }
    );
    expect(bareImport.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const unguardedGlobal = checkV5InvariantsInSource(
      'packages/router/src/bad-global.ts',
      'export const env = process.env.NODE_ENV;',
      { checkPortableNodeImport: true }
    );
    expect(unguardedGlobal.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const guardedGlobal = checkV5InvariantsInSource(
      'packages/router/src/good-guarded.ts',
      "export const env = typeof process !== 'undefined' ? process.env.NODE_ENV : undefined;",
      { checkPortableNodeImport: true }
    );
    expect(guardedGlobal).toEqual([]);
  });

  it('does not let a distant process guard whitelist an unguarded process.env access', () => {
    const violations = checkV5InvariantsInSource(
      'packages/router/src/distant-guard.ts',
      "if (typeof process !== 'undefined') {}\nexport const env = process.env.NODE_ENV;",
      { checkPortableNodeImport: true }
    );
    expect(violations.some((v) => v.rule === 'l1-node-import')).toBe(true);
  });

  it('allows multi-statement and multiple process accesses inside an enclosing typeof process guard', () => {
    const validSnippets = [
      "export function f() {\n  if (typeof process !== 'undefined') {\n\n    return process.env.FOO;\n  }\n  return undefined;\n}",
      "export function f() {\n  if (typeof process !== 'undefined') {\n    const prefix = 'x';\n    return prefix + process.env.FOO;\n  }\n  return undefined;\n}",
      "export function f() {\n  if (typeof process !== 'undefined') {\n    const a = process.env.A;\n    const b = process.env.B;\n    return [a, b];\n  }\n  return [];\n}",
      "export function f() {\n  if (typeof process === 'undefined') return undefined;\n  return process.env.FOO;\n}",
    ];
    for (const snippet of validSnippets) {
      expect(
        checkV5InvariantsInSource('packages/router/src/valid-guard.ts', snippet, {
          checkPortableNodeImport: true,
        })
      ).toEqual([]);
    }
  });

  it('rejects raw DeadlineScheduler registerArg/registerId calls outside deadline-scheduler.ts', () => {
    const bad = checkV5InvariantsInSource(
      'packages/adapters/node/src/adapter.ts',
      'const id = scheduler.registerArg(deadlineMs, cb, arg);'
    );
    expect(bad.some((v) => v.rule === 'deadline-raw-register')).toBe(true);

    const allowed = checkV5InvariantsInSource(
      'packages/runtime/src/deadline-scheduler.ts',
      'export function test(s: any) { return s.registerArg(1, () => {}, null); }'
    );
    expect(allowed.some((v) => v.rule === 'deadline-raw-register')).toBe(false);

    const safeTry = checkV5InvariantsInSource(
      'packages/adapters/node/src/adapter.ts',
      'const id = scheduler.tryRegisterArg(deadlineMs, cb, arg);'
    );
    expect(safeTry.some((v) => v.rule === 'deadline-raw-register')).toBe(false);
  });

  it('rejects Phase 3 analytics/anomaly symbols in production source files', () => {
    const bad = checkV5InvariantsInSource(
      'packages/observe/src/observe-endpoints.ts',
      'export function detectAnomalies(series: number[]) { return series; }'
    );
    expect(bad.some((v) => v.rule === 'phase3-boundary')).toBe(true);

    const commentOnly = checkV5InvariantsInSource(
      'packages/runtime/src/universal-context.ts',
      '// waitUntil can flush analytics beacons\nexport const ok = true;'
    );
    expect(commentOnly.some((v) => v.rule === 'phase3-boundary')).toBe(false);
  });

  it('rejects workflow-marker test filenames while allowing domain-named test files', () => {
    const flagged = [
      'packages/adapters/node/src/__tests__/wave3-foo.test.ts',
      'packages/runtime/src/__tests__/s2-signal-peek.test.ts',
      'packages/profiler/src/__tests__/m4-profiler-hardening.test.ts',
    ];
    for (const file of flagged) {
      const violations = checkV5InvariantsInSource(file, 'export const ok = true;');
      expect(violations.some((v) => v.rule === 'workflow-test-name')).toBe(true);
    }

    const allowed = [
      'packages/core/src/__tests__/sha256.test.ts',
      'packages/core/src/__tests__/stage-effects.test.ts',
      'packages/core/src/__tests__/compiler-phase-strict-passes.test.ts',
    ];
    for (const file of allowed) {
      const violations = checkV5InvariantsInSource(file, 'export const ok = true;');
      expect(violations.some((v) => v.rule === 'workflow-test-name')).toBe(false);
    }
  });

  it('rejects dynamic property delete in hot-path packages while allowing Map.delete and non-hot-path packages', () => {
    const hotFiles = [
      'packages/runtime/src/headers.ts',
      'packages/core/src/application.ts',
      'packages/router/src/params.ts',
      'packages/middleware/cookies/src/store.ts',
    ];
    for (const file of hotFiles) {
      const violations = checkV5InvariantsInSource(file, 'export function drop(o: any, k: string) { delete o[k]; }');
      expect(violations.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(true);
    }

    const dynamicDeleteForms = [
      'export function drop(ctx: any, k: string) { delete ctx.headers[k]; }',
      'export function drop(ctx: any, k: string) { delete ctx?.headers[k]; }',
      'export function drop(ctx: any, k: string) { delete ctx.headers?.[k]; }',
      'export function drop(o: any, k: string) { delete o![k]; }',
      'export function drop(getObj: any, k: string) { delete getObj()[k]; }',
      'export function drop(ctx: any, k: string) { delete ctx.getHeaders()[k]; }',
      'export function drop(getObj: any, k: string) { delete (getObj())[k]; }',
      'export function drop(a: any, b: any, c: any, k: string) { delete (a ? (b) : c)[k]; }',
      'export function drop(o: any, k: string) { delete ((o))[k]; }',
      'export function drop(ctx: any, k: string) { delete (ctx).headers[k]; }',
      'export function drop(o: any, k: string) { delete o\r\n  [k]; }',
      'export function drop(o: any, k: string) { delete (o[k]); }',
      'export function drop(o: any, k: string) { delete ((o[k])); }',
      'export function drop(o: any, k: string) { delete (o[k]!); }',
      'export function drop(o: any, k: string) { delete (o?.headers?.[k]); }',
      'export function drop(o: any, k: string) { Reflect.deleteProperty(o, k); }',
      'export function drop(o: any, k: string) { Reflect.deleteProperty.call(Reflect, o, k); }',
      'export function drop(o: any, k: string) { Reflect.deleteProperty.apply(Reflect, [o, k]); }',
      'export function drop(o: any, k: string) { const del = Reflect.deleteProperty; del(o, k); }',
      'export function drop(o: any, k: string) { const { deleteProperty } = Reflect; deleteProperty(o, k); }',
      'export function drop(o: any, k: string) { const {\n  deleteProperty,\n  ownKeys,\n} = Reflect; deleteProperty(o, k); }',
      'export function drop(o: any, k: string) { const { deleteProperty = () => false } = Reflect; deleteProperty(o, k); }',
      `export function drop(o: any, k: string) { const { deleteProperty } = /* ${'x'.repeat(80)} */ Reflect; deleteProperty(o, k); }`,
    ];
    for (const snippet of dynamicDeleteForms) {
      const violations = checkV5InvariantsInSource('packages/runtime/src/context.ts', snippet);
      expect(violations.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(true);
    }

    const allowedForms = [
      'export function drop(m: Map<string, string>, k: string) { m.delete(k); /* delete o[k] */ }',
      'export function drop(o: any) { delete o.foo; }',
      'export function drop(o: any) { delete (o.foo); }',
      'export class Store { delete(k: string) { return this.m[k]; } }',
      'export const api = { delete: (k: string) => k };',
    ];
    for (const snippet of allowedForms) {
      const violations = checkV5InvariantsInSource('packages/runtime/src/headers.ts', snippet);
      expect(violations.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(false);
    }

    const nonHotPath = checkV5InvariantsInSource(
      'packages/dev/src/config.ts',
      'export function drop(o: any, k: string) { delete o[k]; }'
    );
    expect(nonHotPath.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(false);

    const colocatedTest = checkV5InvariantsInSource(
      'packages/runtime/src/headers.test.ts',
      'export function drop(o: any, k: string) { delete o[k]; }'
    );
    expect(colocatedTest.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(false);
  });

  it('rejects legacy Object.prototype.hasOwnProperty.call in production package source files', () => {
    const legacyForms = [
      'export const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);',
      'export const has = (o: object, k: string) => Object.prototype.hasOwnProperty.apply(o, [k]);',
      'export const has = (o: object, k: string) => Object?.prototype?.hasOwnProperty?.call(o, k);',
      'export const has = (o: object, k: string) => ({}).hasOwnProperty.call(o, k);',
      'export const has = (o: object, k: string) => Object.prototype\r\n  .hasOwnProperty\n  .call(o, k);',
      'export const has = (o: object, k: string) => Object.prototype.hasOwnProperty.bind(o)(k);',
      'export const has = (o: object, k: string) => { const h = Object.prototype.hasOwnProperty; return h.call(o, k); };',
      'export const has = (o: object, k: string) => { const { hasOwnProperty } = Object.prototype; return hasOwnProperty.call(o, k); };',
      `export const has = (o: object, k: string) => { const { hasOwnProperty } = /* ${'x'.repeat(80)} */ Object.prototype; return hasOwnProperty.call(o, k); };`,
    ];
    for (const snippet of legacyForms) {
      const violations = checkV5InvariantsInSource('packages/adapters/serverless/src/azure.ts', snippet);
      expect(violations.some((v) => v.rule === 'no-hasown-legacy')).toBe(true);
    }

    const modern = checkV5InvariantsInSource(
      'packages/adapters/serverless/src/azure.ts',
      'export const has = (o: object, k: string) => Object.hasOwn(o, k); // Object.prototype.hasOwnProperty.call'
    );
    expect(modern.some((v) => v.rule === 'no-hasown-legacy')).toBe(false);

    const inTests = [
      'packages/router/src/__tests__/match-safety.test.ts',
      'packages/router/src/match-safety.test.ts',
      'packages/router/src/match-safety.spec.ts',
    ];
    for (const file of inTests) {
      const violations = checkV5InvariantsInSource(
        file,
        'export const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);'
      );
      expect(violations.some((v) => v.rule === 'no-hasown-legacy')).toBe(false);
    }
  });

  it('scans pathological delete/destructuring inputs in linear time without ReDoS or stack overflow', () => {
    const start = performance.now();
    const repeatedHasOwn = `{ ${'hasOwnProperty '.repeat(4000)}} = x;`;
    const repeatedReflect = `{ ${'deleteProperty '.repeat(4000)}} = x;`;
    const deepParens = `delete ${'('.repeat(4000)}o.foo${')'.repeat(4000)};`;
    const deepDynamicParens = `delete ${'('.repeat(4000)}o[k]${')'.repeat(4000)};`;
    const unbalancedDeletes = 'delete ('.repeat(2000);
    const interleaved = `delete ${'('.repeat(4000)}${']'.repeat(4000)}`;
    const repeatedReflectAliases = 'const a = Reflect;\n'.repeat(4000);
    const deleteLtChain = 'delete a < 1 && '.repeat(4000) + 'true;';
    const chainedAssign = 'a = '.repeat(4000) + 'delete o.foo;';
    const unclosedRegexClass = '/['.repeat(4000) + ' delete o.foo;';
    const ternaryNoSemi = 'a ? b : '.repeat(3000) + 'delete o.foo';
    const ternaryCallChain = 'a ? fn(x) : '.repeat(4000) + 'delete o.foo;';
    const ternaryParenChain = 'a ? (x) : '.repeat(4000) + 'delete o.foo;';
    const gtParenChain = 'const r = ' + 'a > (b) > '.repeat(4000) + '(b); delete o.foo;';
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', repeatedHasOwn)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', repeatedReflect)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', deepParens)).toEqual([]);
    expect(
      checkV5InvariantsInSource('packages/runtime/src/perf.ts', deepDynamicParens).some(
        (v) => v.rule === 'no-dynamic-delete-hotpath'
      )
    ).toBe(true);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', unbalancedDeletes)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', interleaved)).toEqual([]);
    expect(
      checkV5InvariantsInSource('packages/runtime/src/perf.ts', repeatedReflectAliases)
    ).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', deleteLtChain)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', chainedAssign)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', unclosedRegexClass)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', ternaryNoSemi)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', ternaryCallChain)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', ternaryParenChain)).toEqual([]);
    expect(checkV5InvariantsInSource('packages/runtime/src/perf.ts', gtParenChain)).toEqual([]);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(250);
  });

  it('rejects typed, wrapped, computed-key, and aliased Reflect/Object.prototype forms in production code', () => {
    const deleteForms = [
      'const { deleteProperty }: typeof Reflect = Reflect;',
      'const { deleteProperty } = (Reflect);',
      'const { deleteProperty } = ((Reflect));',
      'const { deleteProperty } = ((globalThis.Reflect));',
      'const { deleteProperty }: { [k: string]: any } = Reflect;',
      'const { deleteProperty = () => false } = Reflect;',
      'const { deleteProperty } = globalThis.Reflect;',
      "Reflect['deleteProperty'](o, k);",
      "Reflect?.['deleteProperty'](o, k);",
      "(Reflect)['deleteProperty'](o, k);",
      "globalThis['Reflect'].deleteProperty(o, k);",
      'Reflect[`deleteProperty`](o, k);',
      '(Reflect).deleteProperty(o, k);',
      'Reflect!.deleteProperty(o, k);',
      'const { deleteProperty } = Reflect!;',
      'const { deleteProperty } = Reflect as any;',
      'const { deleteProperty } = Reflect as typeof Reflect;',
      'const R = Reflect; R.deleteProperty(o, k);',
      "const R = Reflect; R['deleteProperty'](o, k);",
      'const R = (Reflect); R.deleteProperty(o, k);',
      'const R: typeof Reflect = Reflect; R.deleteProperty(o, k);',
      'const R = Reflect as any; R.deleteProperty(o, k);',
      'const s = "a\\\n//"; delete o[k];',
      'return `${delete o[k]}`;',
      'delete getObj<Record<string, unknown>>()[k];',
      'delete (a, o[k]);',
      'delete (a ? b[k] : c[k]);',
      'delete (a || b[k]);',
      'delete {}[k];',
      'delete [o][0][k];',
      'const { deleteProperty } = globalThis.Reflect\ndeleteProperty(o, k)',
      'const R = Reflect\nR.deleteProperty(o, k)',
      'if (Reflect) { Reflect.deleteProperty(o, k); }',
      'const R = Reflect; if (R) { R.deleteProperty(o, k); }',
      'while (Reflect) { Reflect.deleteProperty(o, k); break; }',
      'const Reflect = {}; const { deleteProperty } = globalThis.Reflect; deleteProperty(o, k);',
      'return a ? getObj(Reflect) : { x: Reflect.deleteProperty(o, k) };',
      'const R = Reflect; return a ? getObj(R) : { x: R.deleteProperty(o, k) };',
      'return a ? getObj(Reflect) : () => Reflect.deleteProperty(o, k);',
      'const f = a ? (Reflect) : () => { Reflect.deleteProperty(o, k); };',
      'const f = a ? (Reflect) : () => Reflect.deleteProperty(o, k);',
      'const f = a ? (Reflect) : async () => { Reflect.deleteProperty(o, k); };',
    ];
    const missedDelete = deleteForms.filter(
      (snippet) =>
        !checkV5InvariantsInSource(
          'packages/runtime/src/context.ts',
          `export function f(o: any, k: string, getObj: any, a: any, b: any, c: any) { ${snippet} }`
        ).some((v) => v.rule === 'no-dynamic-delete-hotpath')
    );
    expect(missedDelete).toEqual([]);

    const legacyForms = [
      'const { hasOwnProperty }: typeof Object.prototype = Object.prototype;',
      'const { hasOwnProperty } = (Object.prototype);',
      'const { hasOwnProperty: h } = ((Object.prototype));',
      'const { hasOwnProperty: h }: { [k: string]: any } = Object.prototype;',
      'const { hasOwnProperty: h } = globalThis.Object.prototype;',
      'const { hasOwnProperty } = globalThis.Object.getPrototypeOf({});',
      'const { hasOwnProperty } = Object.getPrototypeOf({});',
      'const { hasOwnProperty } = Object.prototype!;',
      'const { hasOwnProperty } = Object.prototype as any;',
      'const { hasOwnProperty } = Object.getPrototypeOf({}) as any;',
      'const { hasOwnProperty } = new Object();',
      "Object.prototype['hasOwnProperty'].call(o, k);",
      "const h = Object.prototype['hasOwnProperty']; return h.call(o, k);",
      "Object.prototype?.['hasOwnProperty'].call(o, k);",
      'Object.hasOwnProperty.call(o, k);',
      'const p = Object.prototype; p.hasOwnProperty.call(o, k);',
      "const p = Object.prototype; return p['hasOwnProperty'].call(o, k);",
      '[].hasOwnProperty.call(o, k);',
      '[]["hasOwnProperty"].call(o, k);',
      '[].hasOwnProperty["call"](o, k);',
      'o.hasOwnProperty(k);',
      'o?.hasOwnProperty?.(k);',
      'o.hasOwnProperty<string>(k);',
      'const fn = o.hasOwnProperty; fn.call(o, k);',
      'const fn = o.hasOwnProperty; const g = fn; g.call(o, k);',
      'const fn = o.hasOwnProperty; if (fn) { fn.call(o, k); }',
      'const fn = o.hasOwnProperty; return o ? o(fn) : { x: fn.call(o, k) };',
      'return o ? o(Object) : { x: Object.prototype.hasOwnProperty.call(o, k) };',
      'const f = o ? (Object) : () => { Object.prototype.hasOwnProperty.call(o, k); };',
      'const f = o ? (Object) : () => Object.prototype.hasOwnProperty.call(o, k);',
      'const { hasOwnProperty } = Object.prototype\nhasOwnProperty.call(o, k)',
    ];
    const missedLegacy = legacyForms.filter(
      (snippet) =>
        !checkV5InvariantsInSource(
          'packages/adapters/serverless/src/azure.ts',
          `export function f(o: any, k: string) { ${snippet} }`
        ).some((v) => v.rule === 'no-hasown-legacy')
    );
    expect(missedLegacy).toEqual([]);
  });

  it('avoids false positives on type-level indexed access, destructuring aliases, scoped shadowing, and plain property reads', () => {
    const allowedSnippets = [
      'export type HasOwn = Foo["hasOwnProperty"];',
      'export type Del = typeof Reflect["deleteProperty"];',
      'export const { a: deleteProperty } = Reflect as any;',
      'export const { a: hasOwnProperty } = Object.prototype as any;',
      'export function a() { const o = {}; return o; } export function b(o: { hasOwnProperty: boolean }) { return o.hasOwnProperty; }',
      'export function f(getObj: () => { hasOwnProperty: boolean }) { return getObj().hasOwnProperty; }',
      'export function a() { const R = Reflect; return R; } export function b(R: { deleteProperty: () => void }) { return R.deleteProperty(); }',
      'export function f(Reflect: { deleteProperty: boolean }) { return Reflect.deleteProperty; }',
      'export function a() { const R = Reflect; { const R = { deleteProperty() {} }; R.deleteProperty(); } return R; }',
      'export function f(Object: { prototype: { hasOwnProperty: boolean } }) { return Object.prototype.hasOwnProperty; }',
      'export function f({ Reflect }: { Reflect: { deleteProperty: boolean } }) { return Reflect.deleteProperty; }',
      'export const f = Reflect => Reflect.deleteProperty(o, k);',
      'export const g = Object => Object.prototype.hasOwnProperty.call(o, k);',
      'export function f(dict: Record<string, string>) { return dict["hasOwnProperty"]; }',
    ];
    const falsePositives = allowedSnippets.filter(
      (snippet) => checkV5InvariantsInSource('packages/runtime/src/context.ts', snippet).length > 0
    );
    expect(falsePositives).toEqual([]);
  });

  it('does not flag code-like Reflect.deleteProperty or hasOwnProperty inside string literals', () => {
    const violations = checkV5InvariantsInSource(
      'packages/runtime/src/context.ts',
      [
        'export const msg1 = "obj.hasOwnProperty.call(o, k)";',
        'export const msg2 = "Reflect.deleteProperty(o, k)";',
        'export const msg3 = "Reflect[\'deleteProperty\'](o, k)";',
      ].join('\n')
    );
    expect(violations).toEqual([]);
  });

  it('keeps flagging hot-path deletes after a string literal containing comment markers', () => {
    const violations = checkV5InvariantsInSource(
      'packages/runtime/src/context.ts',
      'export const u = "http://example.test"; export function drop(o: any, k: string) { delete o[k]; }'
    );
    expect(violations.some((v) => v.rule === 'no-dynamic-delete-hotpath')).toBe(true);
  });

  it('scans built dist artifacts for Node built-in imports while respecting portable entry boundaries', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-v5-dist-'));
    try {
      const write = (rel: string, content: string): void => {
        const full = path.join(root, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
      };

      write('packages/router/dist/index.js', 'export const ok = true;\n');
      write('packages/cls/dist/index.js', 'import { AsyncLocalStorage } from "node:async_hooks";\n');
      write('packages/middleware/form-data/dist/disk.js', 'import fs from "node:fs";\n');
      write('packages/middleware/form-data/dist/index.js', 'import fs from "node:fs";\n');
      write(
        'packages/telemetry/dist/diagnostics/index.js',
        'import dc from "node:diagnostics_channel";\n'
      );
      write('packages/router/dist/leaked.mjs', 'import path from "node:path";\n');
      write('packages/cls/dist/edge.js', 'import crypto from "crypto";\n');
      write('packages/telemetry/dist/index.js', 'import os from "node:os";\n');

      const violations = scanDistForNodeImports(root);
      expect(violations.every((v) => v.rule === 'l1-dist-node-import')).toBe(true);
      expect(violations.map((v) => v.file).sort()).toEqual([
        'packages/cls/dist/edge.js',
        'packages/middleware/form-data/dist/index.js',
        'packages/router/dist/leaked.mjs',
        'packages/telemetry/dist/index.js',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ignores commented dist imports and catches side-effect, minified, require, and portable edge entry imports', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-v5-dist-forms-'));
    try {
      const write = (rel: string, content: string): void => {
        const full = path.join(root, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
      };

      write('packages/router/dist/commented.js', '// example: import x from "node:fs"\n/* require("node:path") */\nexport const doc = "import y from \\"node:os\\"";\n');
      write('packages/router/dist/side-effect.js', 'import "node:fs";\n');
      write('packages/router/dist/minified.js', 'import{readFile}from"node:fs";\n');
      write('packages/router/dist/cjs.js', 'const fs = require("node:fs");\n');
      write('packages/otel/dist/edge.js', 'import"node:zlib";\n');
      write('packages/profiler/dist/edge.js', 'const f = require("fs/promises");\n');
      write('packages/extensions/websocket/dist/index.js', 'import "crypto";\n');

      const violations = scanDistForNodeImports(root);
      expect(violations.map((v) => v.file).sort()).toEqual([
        'packages/extensions/websocket/dist/index.js',
        'packages/otel/dist/edge.js',
        'packages/profiler/dist/edge.js',
        'packages/router/dist/cjs.js',
        'packages/router/dist/minified.js',
        'packages/router/dist/side-effect.js',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('flags duplicate Symbol.for keys across files except the standalone create-nextrush error brand', () => {
    const violations = findDuplicateSymbolForKeys([
      {
        file: 'packages/errors/src/structured.ts',
        source: "export const NEXTRUSH_ERROR_BRAND = Symbol.for('nextrush.error.v1');",
      },
      {
        file: 'packages/create-nextrush/src/errors.ts',
        source: "const BRAND = Symbol.for('nextrush.error.v1');",
      },
      {
        file: 'packages/http-codec/src/symbols.ts',
        source:
          "export const KEY = Symbol.for('@nextrush/http-codec/key');\nexport const SAME = Symbol.for('only.here');\nexport const SAME2 = Symbol.for('only.here');",
      },
      {
        file: 'packages/core/src/dup.ts',
        source: "const DUP = Symbol.for('@nextrush/http-codec/key');",
      },
      {
        file: 'packages/core/src/comment.ts',
        source: "// Symbol.for('only.here')\n/* Symbol.for('@nextrush/http-codec/key') */",
      },
    ]);

    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('symbol-for-duplicate');
    expect(violations[0]?.detail).toContain('@nextrush/http-codec/key');

    const extraErrorBrand = findDuplicateSymbolForKeys([
      {
        file: 'packages/errors/src/structured.ts',
        source: "export const NEXTRUSH_ERROR_BRAND = Symbol.for('nextrush.error.v1');",
      },
      {
        file: 'packages/create-nextrush/src/errors.ts',
        source: "const BRAND = Symbol.for('nextrush.error.v1');",
      },
      {
        file: 'packages/other/src/bad.ts',
        source: "const BAD = Symbol.for('nextrush.error.v1');",
      },
    ]);
    expect(extraErrorBrand).toHaveLength(1);
    expect(extraErrorBrand[0]?.rule).toBe('symbol-for-duplicate');
    expect(extraErrorBrand[0]?.detail).toContain('nextrush.error.v1');
  });

  it('uses token-aware Symbol.for extraction to ignore strings, survive regex literals, and catch no-substitution templates', () => {
    const violations = findDuplicateSymbolForKeys([
      {
        file: 'packages/types/src/doc.ts',
        source: `export const DOC = "Uses Symbol.for('nr.k')";`,
      },
      {
        file: 'packages/core/src/real.ts',
        source: "export const K = Symbol.for('nr.k');",
      },
      {
        file: 'packages/core/src/regex.ts',
        source: "const r1 = /[/*]/;\nconst r2 = /'/;\nexport const T = Symbol.for(`nr.tpl`);",
      },
      {
        file: 'packages/router/src/tpl-dup.ts',
        source: 'export const T2 = Symbol.for(`nr.tpl`);',
      },
    ]);

    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('symbol-for-duplicate');
    expect(violations[0]?.detail).toContain('nr.tpl');
  });

  it('recursively scans relative chunks imported from portable dist entry files', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-v5-dist-chunks-'));
    try {
      const write = (rel: string, content: string): void => {
        const full = path.join(root, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
      };

      write('packages/edge-only/dist/edge.js', 'import { boot } from "./src-chunk.js"; export { boot };\n');
      write('packages/edge-only/dist/src-chunk.js', 'import { watch } from "./nested/watchdog-123.mjs"; export const boot = () => watch();\n');
      write('packages/edge-only/dist/nested/watchdog-123.mjs', 'import fs from "node:fs"; export const watch = () => fs;\n');
      write('packages/edge-only/dist/cycle-a.js', 'import "./cycle-b.js"; export const a = 1;\n');
      write('packages/edge-only/dist/cycle-b.js', 'import "./cycle-a.js"; import "node:os"; export const b = 2;\n');

      const violations = scanDistForNodeImports(
        root,
        [],
        ['packages/edge-only/dist/edge.js', 'packages/edge-only/dist/cycle-a.js']
      );
      expect(violations.map((v) => v.file).sort()).toEqual([
        'packages/edge-only/dist/cycle-b.js',
        'packages/edge-only/dist/nested/watchdog-123.mjs',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('catches side-effect imports, require, comment-spoofed process guards, template interpolations, and Symbol.for variants', () => {
    const sideEffectImport = checkV5InvariantsInSource(
      'packages/router/src/side-effect.ts',
      "import 'node:fs';",
      { checkPortableNodeImport: true }
    );
    expect(sideEffectImport.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const requireNode = checkV5InvariantsInSource(
      'packages/router/src/require-node.ts',
      "const fs = require('node:fs');",
      { checkPortableNodeImport: true }
    );
    expect(requireNode.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const spoofedLineComment = checkV5InvariantsInSource(
      'packages/router/src/spoofed-guard.ts',
      "// typeof process !== 'undefined'\nexport const secret = process.env.SECRET;",
      { checkPortableNodeImport: true }
    );
    expect(spoofedLineComment.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const spoofedBlockComment = checkV5InvariantsInSource(
      'packages/router/src/spoofed-block-guard.ts',
      "export function f() {\n  /* if (typeof process !== 'undefined') */\n  return process.env.SECRET;\n}",
      { checkPortableNodeImport: true }
    );
    expect(spoofedBlockComment.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const templateProcess = checkV5InvariantsInSource(
      'packages/router/src/template-process.ts',
      'export const val = `${process.env.SECRET}`;',
      { checkPortableNodeImport: true }
    );
    expect(templateProcess.some((v) => v.rule === 'l1-node-import')).toBe(true);

    const symbolVariants = [
      'export const A = Symbol.for(`nr.custom`);',
      "export const B = Symbol.for ('nr.custom');",
      "export const C = Symbol?.for('nr.custom');",
    ];
    for (const source of symbolVariants) {
      const violations = checkV5InvariantsInSource('packages/middleware/cors/src/sym.ts', source);
      expect(violations.some((v) => v.rule === 'symbol-for-owner')).toBe(true);
    }

    const root = mkdtempSync(path.join(tmpdir(), 'nr-v5-sym-variants-'));
    try {
      const write = (rel: string, content: string): void => {
        const full = path.join(root, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
      };
      write('packages/core/src/a.ts', 'export const A = Symbol.for(`nr.dup`);\n');
      write('packages/router/src/b.ts', "export const B = Symbol?.for ('nr.dup');\n");
      const repoViolations = validateRepoV5Invariants(root);
      expect(
        repoViolations.some((v) => v.rule === 'symbol-for-duplicate' && v.detail.includes('nr.dup'))
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }

    const stringSpoofCases = [
      `export const x = ("typeof process !== 'undefined'", process.env.SECRET);`,
      `export function f() { const s = "if (typeof process === 'undefined') return"; return process.env.SECRET; }`,
    ];
    for (const src of stringSpoofCases) {
      const vs = checkV5InvariantsInSource('packages/router/src/spoof.ts', src, {
        checkPortableNodeImport: true,
      });
      expect(vs.some((v) => v.rule === 'l1-node-import')).toBe(true);
    }
  });

  it('rejects bracket, non-literal, and bare Symbol.for accesses outside canonical owner allowlist', () => {
    const unauthorizedForms = [
      "export const A = Symbol['for']('nr.bracket');",
      'export const B = Symbol["for"]("nr.bracket");',
      'export const C = Symbol[`for`]("nr.bracket");',
      "export const D = Symbol?.['for']('nr.bracket');",
      "export const E = Symbol.for('a' + 'b');",
      'export const sf = Symbol.for;',
      "export const sf2 = Symbol['for'];",
      "export const sf3 = globalThis.Symbol['for']('nr.global');",
    ];
    for (const source of unauthorizedForms) {
      const violations = checkV5InvariantsInSource('packages/middleware/cors/src/sym.ts', source);
      expect(
        violations.some((v) => v.rule === 'symbol-for-owner'),
        `Expected symbol-for-owner violation for: ${source}`
      ).toBe(true);
    }

    const dupViolations = findDuplicateSymbolForKeys([
      {
        file: 'packages/core/src/a.ts',
        source: "export const A = Symbol['for']('nr.bracket.dup');",
      },
      {
        file: 'packages/router/src/b.ts',
        source: 'export const B = Symbol["for"]("nr.bracket.dup");',
      },
    ]);
    expect(dupViolations).toHaveLength(1);
    expect(dupViolations[0]?.rule).toBe('symbol-for-duplicate');
    expect(dupViolations[0]?.detail).toContain('nr.bracket.dup');
  });

  it('flags node:* imports inside packages/interop/express-bridge/src', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-express-bridge-portable-'));
    try {
      const bridgeDir = path.join(root, 'packages/interop/express-bridge/src');
      mkdirSync(bridgeDir, { recursive: true });
      writeFileSync(
        path.join(bridgeDir, 'continuation.ts'),
        `import { AsyncLocalStorage } from 'node:async_hooks';\nexport const als = new AsyncLocalStorage();\n`,
      );
      const violations = validateRepoV5Invariants(root);
      expect(
        violations.some(
          (v) =>
            v.rule === 'l1-node-import' &&
            v.file === 'packages/interop/express-bridge/src/continuation.ts',
        ),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes cleanly across the live repository', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const violations = validateRepoV5Invariants(repoRoot);
    expect(violations).toEqual([]);
  });

  it('flags drifted phase, total, and priority math in docs/audits/03-gap-checklist.md', () => {
    const drifted = [
      '# Gap Checklist',
      '| Phase | Name | Tasks | □ | ◐ | ☑ | Progress |',
      '|---|---|---|---|---|---|---|',
      '| **Phase 0** | Hygiene | 2 | 1 | 0 | 1 | 50.0% |',
      '| **Total** | | **2** | **2** | **0** | **0** | **0.0%** |',
      '**By Priority:** P0 = 0 (□ 0 / ☑ 0) · P1 = 2 (□ 2 / ☑ 0) · P2 = 0 (□ 0 / ☑ 0) · P3 = 0 (□ 0 / ☑ 0)',
      '# Phase 0 — Hygiene',
      '### ☑ T001 · First task',
      '- **Domain:** Core · **Priority:** P0 · **Status:** ☑ Completed',
      '### ☐ T002 · Second task',
      '- **Domain:** Core · **Priority:** P1 · **Status:** □ Not Started',
    ].join('\n');

    const root = mkdtempSync(path.join(tmpdir(), 'nr-checklist-drift-'));
    try {
      mkdirSync(path.join(root, 'packages'), { recursive: true });
      mkdirSync(path.join(root, 'docs/audits'), { recursive: true });
      writeFileSync(path.join(root, 'docs/audits/03-gap-checklist.md'), drifted);
      const violations = validateRepoV5Invariants(root);
      expect(violations.some((v) => v.rule === 'audit-checklist-math')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('flags a gap-checklist narrative that still calls a completed task open', () => {
    const drifted = [
      '# Gap Checklist',
      '| Phase | Name | Tasks | □ | ◐ | ☑ | Progress |',
      '|---|---|---|---|---|---|---|',
      '| **Phase 0** | Hygiene | 2 | 1 | 0 | 1 | 50.0% |',
      '| **Total** | | **2** | **1** | **0** | **1** | **50.0%** |',
      '**By Priority:** P0 = 1 (□ 0 / ☑ 1) · P1 = 1 (□ 1 / ☑ 0) · P2 = 0 (□ 0 / ☑ 0) · P3 = 0 (□ 0 / ☑ 0)',
      '| **Enterprise Readiness** | **58%** *(spot-checks of T001 found it still open)* |',
      '# Phase 0 — Hygiene',
      '### ☑ T001 · First task',
      '- **Domain:** Core · **Priority:** P0 · **Status:** ☑ Completed',
      '### ☐ T002 · Second task',
      '- **Domain:** Core · **Priority:** P1 · **Status:** □ Not Started',
    ].join('\n');

    const root = mkdtempSync(path.join(tmpdir(), 'nr-checklist-narrative-'));
    try {
      mkdirSync(path.join(root, 'packages'), { recursive: true });
      mkdirSync(path.join(root, 'docs/audits'), { recursive: true });
      writeFileSync(path.join(root, 'docs/audits/03-gap-checklist.md'), drifted);
      const violations = validateRepoV5Invariants(root);
      expect(violations.some((v) => v.rule === 'audit-checklist-math' && v.detail.includes('T001'))).toBe(
        true
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('flags RFC INDEX glance counts that disagree with listed catalogue rows', () => {
    const drifted = [
      '# NextRush RFC Index',
      '',
      '| Group | Scope | RFCs |',
      '| --- | --- | ---: |',
      '| [`request-data/`](request-data/) | Route metadata | 1 |',
      '| [`dev-tooling/`](dev-tooling/) | Dev tooling | 1 |',
      '',
      '### Request data',
      '',
      '| # | RFC | Status |',
      '| --- | --- | --- |',
      '| 002 | [Route Metadata](request-data/002-route-metadata.md) | Shipped |',
      '| 003 | [Stream](request-data/003-stream.md) | Shipped |',
      '',
      '### Developer tooling',
      '',
      '| # | RFC | Status |',
      '| --- | --- | --- |',
      '| 019 | [Dev tooling](dev-tooling/019-dev-tooling-capability.md) | Approved |',
    ].join('\n');

    const root = mkdtempSync(path.join(tmpdir(), 'nr-rfc-index-drift-'));
    try {
      mkdirSync(path.join(root, 'packages'), { recursive: true });
      mkdirSync(path.join(root, 'docs/RFC'), { recursive: true });
      writeFileSync(path.join(root, 'docs/RFC/INDEX.md'), drifted);
      const violations = validateRepoV5Invariants(root);
      expect(
        violations.some((v) => v.rule === 'rfc-index-count' && v.detail.includes('request-data'))
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('flags public-package counts in current docs that disagree with package.json manifests', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-package-count-drift-'));
    try {
      mkdirSync(path.join(root, 'packages/core'), { recursive: true });
      mkdirSync(path.join(root, 'packages/router'), { recursive: true });
      mkdirSync(path.join(root, 'packages/private-fixture'), { recursive: true });
      mkdirSync(path.join(root, 'apps/website/content/docs/help'), { recursive: true });
      writeFileSync(
        path.join(root, 'packages/core/package.json'),
        JSON.stringify({ name: '@nextrush/core', version: '4.4.0' })
      );
      writeFileSync(
        path.join(root, 'packages/router/package.json'),
        JSON.stringify({ name: '@nextrush/router', version: '4.4.0' })
      );
      writeFileSync(
        path.join(root, 'packages/private-fixture/package.json'),
        JSON.stringify({ name: '@nextrush/private-fixture', version: '0.0.0', private: true })
      );
      writeFileSync(
        path.join(root, 'apps/website/content/docs/help/compatibility-matrix.mdx'),
        '**Total: 41 public packages.** Independently-versioned packages: 33 packages\n'
      );
      const violations = validateRepoV5Invariants(root);
      expect(
        violations.some(
          (v) => v.rule === 'public-package-count' && v.detail.includes('41') && v.detail.includes('2')
        )
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
