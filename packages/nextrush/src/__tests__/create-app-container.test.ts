import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContainer } from '@nextrush/di';
import { describe, expect, it } from 'vitest';
import { createApp } from '../index.js';

describe('createApp() container ownership', () => {
  it('leaves app.container undefined by default (DI-free functional path)', () => {
    const app = createApp();

    expect(app.container).toBeUndefined();
  });

  it('honors an explicitly passed container', () => {
    const custom = createContainer();

    const app = createApp({ container: custom });

    expect(app.container).toBe(custom);
  });

  it('does not statically import @nextrush/di (functional-path purity)', () => {
    const indexPath = fileURLToPath(new URL('../index.ts', import.meta.url));
    const source = readFileSync(indexPath, 'utf8');

    expect(source).not.toMatch(/from\s+['"]@nextrush\/di['"]/);
  });
});
