import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  certInputs,
  featureSupport,
  renderCertificationMarkdown,
  type CertInput,
} from '../certification';

const here = dirname(fileURLToPath(import.meta.url));
const docPath = join(here, '..', '..', '..', '..', '..', 'docs', 'runtime-certification-matrix.md');

function inputByName(name: string): CertInput {
  const input = certInputs().find((i) => i.name === name);
  if (input === undefined) throw new Error(`no cert input for ${name}`);
  return input;
}

describe('certification matrix', () => {
  it('9.2 derives real per-runtime differences from capability/flag data', () => {
    expect(featureSupport('Timeouts', inputByName('node'))).toBe('full');
    expect(featureSupport('Timeouts', inputByName('edge'))).toBe('full');
    expect(featureSupport('Shutdown', inputByName('edge'))).toBe('na');
    expect(featureSupport('Shutdown', inputByName('serverless'))).toBe('na');
    expect(featureSupport('Shutdown', inputByName('node'))).toBe('full');
    expect(featureSupport('AbortSignal', inputByName('serverless'))).toBe('partial');
    expect(featureSupport('AbortSignal', inputByName('node'))).toBe('full');
  });

  it('keeps multipart and compression at capability-only until implementations are exercised', () => {
    for (const driver of certInputs()) {
      expect(featureSupport('Multipart', driver)).toBe('capability-only');
      expect(featureSupport('Compression', driver)).toBe('capability-only');
    }
  });

  it('9.4 the committed matrix doc is in sync with the generator (CI drift guard)', async () => {
    await expect(renderCertificationMarkdown()).toMatchFileSnapshot(docPath);
  });
});
