// Real-runtime runners alias this module specifier to bun:test or @std/expect
// so the shared suite runs without importing vitest directly.
export { expect, it } from 'vitest';
