import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAYGROUND_PRESETS, presetToProject } from '../presets';
import { decodeShareHash, encodeShareHash } from '../share';

describe('playground URL share codec', () => {
  it('round-trips every built-in preset cleanly via #v1= deflate-raw hash', async () => {
    for (const preset of PLAYGROUND_PRESETS) {
      const project = presetToProject(preset);
      const hash = await encodeShareHash(project);
      assert.ok(hash.startsWith('#v1='));
      const decoded = await decodeShareHash(hash);
      assert.deepEqual(decoded, project);
    }
  });

  it('rejects invalid, empty, or malformed share hashes safely without throwing', async () => {
    assert.equal(await decodeShareHash(''), null);
    assert.equal(await decodeShareHash('#other=abc'), null);
    assert.equal(await decodeShareHash('#v1=not-valid-deflate!!!'), null);
  });

  it('rejects oversized payloads above 64 KB', async () => {
    const huge = presetToProject(PLAYGROUND_PRESETS[0]);
    const oversized = {
      ...huge,
      files: { [huge.entry]: 'a'.repeat(70 * 1024) },
    };
    await assert.rejects(() => encodeShareHash(oversized), /64 KB/);
  });
});
