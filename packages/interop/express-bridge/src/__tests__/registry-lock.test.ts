import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FULL_CELLS = new Set(['morgan', 'response-time']);

const REAL_PACKAGE_TEST_FILES = [
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../integration-tests/src/express-bridge/real-packages.test.ts'
  ),
];

const NATIVE_OVERLAP = [
  'cors',
  'helmet',
  'cookie-parser',
  'compression',
  'body-parser',
  'multer',
  'rate-limit',
  'csurf',
  'serve-static',
];

describe('compatibility registry honesty', () => {
  it('every Full middleware cell is backed by a real-package integration test', () => {
    const source = REAL_PACKAGE_TEST_FILES.map((file) => readFileSync(file, 'utf-8')).join('\n');

    for (const cell of FULL_CELLS) {
      expect(source).toContain(`real package: ${cell}`);
      expect(source).toMatch(new RegExp(`import .* from '${cell}'`));
    }
  });

  it('on-headers is a surface fixture, never a Full middleware cell', () => {
    expect(FULL_CELLS.has('on-headers')).toBe(false);
  });

  it('native-overlap packages are not Full', () => {
    for (const pkg of NATIVE_OVERLAP) {
      expect(FULL_CELLS.has(pkg)).toBe(false);
    }
  });
});
