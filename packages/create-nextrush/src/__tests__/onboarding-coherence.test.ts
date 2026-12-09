import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const indexSource = readFileSync(fileURLToPath(new URL('../index.ts', import.meta.url)), 'utf-8');
const planSource = readFileSync(fileURLToPath(new URL('../plan.ts', import.meta.url)), 'utf-8');

describe('CLI onboarding is coherent and honest (task 6.5)', () => {
  it('F-14: outro uses correct NextRush branding (capital R), not "Nextrush"', () => {
    expect(indexSource).toContain('NextRush');
    expect(indexSource).not.toMatch(/Happy coding with Nextrush/);
  });

  it('F-15: next steps include the URL to open for the selected style', () => {
    expect(planSource).toContain('getVerificationUrl');
    expect(planSource).toMatch(/localhost:8080\/health/);
    expect(planSource).toMatch(/localhost:8080\/api\/health/);
  });

  it('F-18: the version probe is gated on install (skipped when --no-install)', () => {
    expect(indexSource).toMatch(/if \(args\.install\)/);
    expect(indexSource).toContain('Checking latest versions...');
  });
});
