import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FEATURES,
  certInputs,
  coverageOf,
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
  it('9.1 tags every feature and covers all conformance targets', () => {
    expect(FEATURES.length).toBe(10);
    const names = certInputs().map((i) => i.name);
    expect(names).toEqual(['node', 'bun', 'deno', 'edge', 'serverless', 'nextjs']);
  });

  it('9.2 derives real per-runtime differences from capability/flag data', () => {
    expect(featureSupport('Timeouts', inputByName('node'))).toBe('full');
    expect(featureSupport('Timeouts', inputByName('edge'))).toBe('full');
    expect(featureSupport('Shutdown', inputByName('edge'))).toBe('na');
    expect(featureSupport('Shutdown', inputByName('serverless'))).toBe('na');
    expect(featureSupport('Shutdown', inputByName('node'))).toBe('full');
    expect(featureSupport('AbortSignal', inputByName('serverless'))).toBe('partial');
    expect(featureSupport('AbortSignal', inputByName('node'))).toBe('full');
  });

  it('9.3 a seeded capability regression drops the runtime score', () => {
    const bun = inputByName('bun');
    const base = coverageOf(bun);
    const regressed: CertInput = {
      ...bun,
      capabilities: { ...bun.capabilities, webStreams: false, nodeStreams: false },
    };
    expect(coverageOf(regressed)).toBeLessThan(base);
  });

  it('9.5 (F-02) capability-only features are not counted full/proven', () => {
    expect(featureSupport('WebSockets', inputByName('node'))).toBe('capability-only');
    expect(featureSupport('Multipart', inputByName('node'))).toBe('capability-only');
    expect(featureSupport('Compression', inputByName('node'))).toBe('capability-only');
  });

  it('9.6 (F-02) executed-assertion features (Streaming/SSE) earn full, not capability-only', () => {
    expect(featureSupport('Streaming', inputByName('node'))).toBe('full');
    expect(featureSupport('SSE', inputByName('node'))).toBe('full');
  });

  it('9.7 (F-02) capability-only scores 0 toward coverage, like none — never inflating the published %', () => {
    const node = inputByName('node');
    const withCapabilityOnlyFeature = coverageOf(node);
    const asIfNone: CertInput = {
      ...node,
      capabilities: { ...node.capabilities, webSocket: false },
    };
    expect(coverageOf(asIfNone)).toBe(withCapabilityOnlyFeature);
  });

  it('9.4 the committed matrix doc is in sync with the generator (CI drift guard)', async () => {
    await expect(renderCertificationMarkdown()).toMatchFileSnapshot(docPath);
  });

  it('6.2 (R5) every input carries a proof level distinguishing real-runtime from simulated', () => {
    expect(inputByName('node').proofLevel).toBe('real-runtime');
    expect(inputByName('bun').proofLevel).toBe('real-runtime');
    expect(inputByName('deno').proofLevel).toBe('real-runtime');
    expect(inputByName('edge').proofLevel).toBe('real-runtime');
    expect(inputByName('serverless').proofLevel).toBe('simulated');
  });

  it('6.2 (R5) the rendered matrix labels each runtime with its proof level', () => {
    const md = renderCertificationMarkdown();
    expect(md).toContain('real-runtime');
    expect(md).toContain('simulated');
  });
});
