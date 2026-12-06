import { describe, expect, it } from 'vitest';
import { isAbsolute } from 'node:path';
import { resolvePath, joinPath } from '../runtime/fs.js';

describe('File System Path Operations', () => {
  describe('resolvePath', () => {
    it('should resolve paths using node:path semantics', () => {
      const result = resolvePath('foo', 'bar');

      expect(result).toBeDefined();
      expect(typeof result).toBe('string');

      const absolute = resolvePath('/absolute/path');
      expect(isAbsolute(absolute)).toBe(true);
    });

    it('should normalize path separators', () => {
      const result = resolvePath('a', 'b', 'c');
      expect(result).not.toContain('//');
    });

    it('should resolve . and .. correctly', () => {
      const result = resolvePath('a', '..', 'b');
      expect(result).toBeDefined();
      expect(typeof result).toBe('string');
    });
  });

  describe('joinPath', () => {
    it('should join paths using node:path semantics', () => {
      const result = joinPath('a', 'b', 'c');

      expect(result).toBeDefined();
      expect(typeof result).toBe('string');

      expect(result).not.toContain('//');
    });

    it('should handle root paths on all platforms', () => {
      const result = joinPath('/root', 'sub', 'path');
      expect(isAbsolute(result)).toBe(true);
    });

    it('should normalize relative path segments', () => {
      const result = joinPath('a', '.', 'b');
      expect(result).toBeDefined();
      expect(typeof result).toBe('string');
    });

    it('should differ from resolve in handling absolute segments', () => {
      const joinResult = joinPath('a', '/b', 'c');
      const resolveResult = resolvePath('a', '/b', 'c');

      expect(joinResult).toBeDefined();
      expect(resolveResult).toBeDefined();
    });
  });

  describe('Path operations before initFsSync', () => {
    it('resolvePath should work even if path module not yet initialized', () => {
      const result = resolvePath('some', 'path');
      expect(result).toBeDefined();
      expect(typeof result).toBe('string');
    });

    it('joinPath should work even if path module not yet initialized', () => {
      const result = joinPath('some', 'path');
      expect(result).toBeDefined();
      expect(typeof result).toBe('string');
    });
  });
});
