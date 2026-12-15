import { describe, expect, it } from 'vitest';
import { resolveLoaderFromUrl } from '../runtime/node-modules.js';

describe('Node Modules Loader Resolution', () => {
  describe('resolveLoaderFromUrl', () => {
    it('should resolve to the in-repo hooks module when not in dist', () => {
      const src = 'file:///home/u/pkg/src/runtime/node-modules.ts';
      const result = resolveLoaderFromUrl(src);
      expect(result).toBe('file:///home/u/pkg/src/loaders/swc-hooks.mjs');
    });

    it('should resolve to file:// URL for posix dist location', () => {
      const posixDist = 'file:///home/u/pkg/dist/runtime/node-modules.js';
      const result = resolveLoaderFromUrl(posixDist);

      expect(result).toMatch(/^file:\/\//);

      expect(result).toContain('/dist/loaders/swc-loader.mjs');

      expect(result).not.toContain('/C:/');
    });

    it('should resolve to file:// URL for windows dist location', () => {
      const windowsDist = 'file:///C:/Users/u/pkg/dist/runtime/node-modules.js';
      const result = resolveLoaderFromUrl(windowsDist);

      expect(result).toMatch(/^file:\/\//);

      expect(result).toContain('/dist/loaders/swc-loader.mjs');

      expect(result).toMatch(/file:\/\/\/C:/);

      expect(result).toBe('file:///C:/Users/u/pkg/dist/loaders/swc-loader.mjs');
    });

    it('should produce identical results for identical paths across platforms', () => {
      const posixDist = 'file:///home/user/nextrush/dist/runtime/node-modules.js';
      const windowsDist = 'file:///C:/Users/user/nextrush/dist/runtime/node-modules.js';

      const posixResult = resolveLoaderFromUrl(posixDist);
      const windowsResult = resolveLoaderFromUrl(windowsDist);

      expect(posixResult).toMatch(/^file:\/\//);
      expect(windowsResult).toMatch(/^file:\/\//);

      expect(posixResult).toContain('/dist/loaders/swc-loader.mjs');
      expect(windowsResult).toContain('/dist/loaders/swc-loader.mjs');

      expect(posixResult).toBe('file:///home/user/nextrush/dist/loaders/swc-loader.mjs');
      expect(windowsResult).toBe('file:///C:/Users/user/nextrush/dist/loaders/swc-loader.mjs');

      expect(windowsResult).toMatch(/file:\/\/\/C:/);
    });

    it('should maintain file:// scheme validity for node --import', () => {
      const windowsDist = 'file:///C:/Users/nextrush/dist/runtime/node-modules.js';
      const result = resolveLoaderFromUrl(windowsDist);

      expect(result).toBe('file:///C:/Users/nextrush/dist/loaders/swc-loader.mjs');

      const parsed = new URL(result);
      expect(parsed.protocol).toBe('file:');
    });

    it('should resolve correctly when called from dist/cli.js (zero directories under dist/)', () => {
      const cliDist = 'file:///home/u/pkg/dist/cli.js';
      const result = resolveLoaderFromUrl(cliDist);

      expect(result).toMatch(/^file:\/\//);

      expect(result).toContain('/dist/loaders/swc-loader.mjs');
      expect(result).not.toMatch(/\/pkg\/loaders\/swc-loader\.mjs$/);

      expect(result).toBe('file:///home/u/pkg/dist/loaders/swc-loader.mjs');
    });

    it('should resolve to the same absolute loader location regardless of calling-module depth under dist/', () => {
      const depthZero = 'file:///home/u/pkg/dist/cli.js';
      const depthOne = 'file:///home/u/pkg/dist/runtime/node-modules.js';

      const resultZero = resolveLoaderFromUrl(depthZero);
      const resultOne = resolveLoaderFromUrl(depthOne);

      expect(resultZero).toBe(resultOne);
      expect(resultZero).toBe('file:///home/u/pkg/dist/loaders/swc-loader.mjs');
    });
  });
});
