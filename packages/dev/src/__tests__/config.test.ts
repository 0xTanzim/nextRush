import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from '../runtime/fs.js';
import { findEntry, getDefaultWatchPaths, loadConfig, validateDecoratorConfig } from '../utils/config.js';
import { DevError } from '../errors.js';

vi.mock('../runtime/fs.js', () => ({
  existsSync: vi.fn(),
  getCwd: vi.fn(() => '/test/cwd'),
  resolvePath: vi.fn((...paths: string[]) => paths.join('/')),
  joinPath: vi.fn((...paths: string[]) => paths.join('/')),
  readFileSync: vi.fn(() => JSON.stringify({})),
}));

describe('Config Utilities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
  });

  describe('findEntry', () => {
    it('should find src/index.ts if it exists', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => {
        return path.includes('src/index.ts');
      });

      const entry = findEntry();
      expect(entry).toBe('src/index.ts');
    });

    it('should find src/main.ts if index.ts does not exist', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => {
        return path.includes('src/main.ts');
      });

      const entry = findEntry();
      expect(entry).toBe('src/main.ts');
    });

    it('should find index.ts in root if src files do not exist', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => {
        return path.endsWith('/test/cwd/index.ts');
      });

      const entry = findEntry();
      expect(entry).toBe('index.ts');
    });

    it('should return src/index.ts as default if nothing found', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);

      const entry = findEntry();
      expect(entry).toBe('src/index.ts');
    });
  });

  describe('getDefaultWatchPaths', () => {
    it('should return [src] when src directory exists', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => {
        return path.includes('src');
      });

      const paths = getDefaultWatchPaths();
      expect(paths).toEqual(['src']);
    });

    it('should return [.] when src directory does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);

      const paths = getDefaultWatchPaths();
      expect(paths).toEqual(['.']);
    });
  });

  describe('validateDecoratorConfig', () => {
    it('should return no warnings when both decorator options are omitted (functional scaffold)', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => path.includes('tsconfig.json'));
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({
          compilerOptions: {
            strict: true,
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
          },
        })
      );

      expect(validateDecoratorConfig()).toEqual([]);
    });

    it('should return no warnings when both decorator options are true', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => path.includes('tsconfig.json'));
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({
          compilerOptions: {
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
          },
        })
      );

      expect(validateDecoratorConfig()).toEqual([]);
    });

    it('should allow experimentalDecorators: true without emitDecoratorMetadata (v4.2 static inject)', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => path.includes('tsconfig.json'));
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({
          compilerOptions: {
            experimentalDecorators: true,
          },
        })
      );

      expect(validateDecoratorConfig()).toEqual([]);
    });

    it('should warn when emitDecoratorMetadata is true but experimentalDecorators is missing', () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => path.includes('tsconfig.json'));
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({
          compilerOptions: {
            emitDecoratorMetadata: true,
          },
        })
      );

      const out = validateDecoratorConfig();
      expect(out.some((line) => line.includes('experimentalDecorators'))).toBe(true);
    });

    it('should return no warnings when tsconfig.json is missing', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);

      expect(validateDecoratorConfig()).toEqual([]);
    });
  });

  describe('loadConfig', () => {
    it('returns an empty object when neither nextrush.config.ts nor package.json exists', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);

      await expect(loadConfig()).resolves.toEqual({});
    });

    it('throws DevError instead of silently returning {} when nextrush.config.ts fails to load', async () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) =>
        path.endsWith('nextrush.config.ts')
      );

      await expect(loadConfig()).rejects.toThrow(DevError);
      await expect(loadConfig()).rejects.toMatchObject({
        code: 'DEV_CONFIG_LOAD_FAILED',
      });
    });

    it('throws DevError instead of silently returning {} when package.json contains invalid JSON', async () => {
      vi.mocked(fs.existsSync).mockImplementation((path: string) => path.endsWith('package.json'));
      vi.mocked(fs.readFileSync).mockReturnValue('{ invalid json');

      await expect(loadConfig()).rejects.toThrow(DevError);
      await expect(loadConfig()).rejects.toMatchObject({
        code: 'DEV_CONFIG_PARSE_FAILED',
      });
    });
  });
});
