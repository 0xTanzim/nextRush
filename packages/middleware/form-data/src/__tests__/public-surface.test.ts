import { describe, expect, expectTypeOf, it } from 'vitest';
import * as formDataDiskApi from '../disk';
import type { DiskStorageOptions } from '../disk';
import * as formDataApi from '../index';
import type { FileInfo, FormDataErrorCode, FormDataField, FormDataLimits, FormDataOptions, FormDataState, ParsedResult, ScanResult, StorageResult, StorageStrategy, UploadedFile } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended portable runtime symbols from root entry', () => {
    const actualExports = Object.keys(formDataApi).sort();

    const expectedRuntime = [
      'formData',
      'MemoryStorage',
      'parseMultipart',
      'BoundaryScanner',
      'FormDataError',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('exports DiskStorage exclusively from the ./disk subpath', () => {
    expect('DiskStorage' in formDataApi).toBe(false);
    expect(Object.keys(formDataDiskApi).sort()).toEqual(['DiskStorage']);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from root and ./disk barrels', () => {
    type Surface = [DiskStorageOptions, ParsedResult, ScanResult, FileInfo, FormDataErrorCode, FormDataField, FormDataLimits, FormDataOptions, FormDataState, StorageResult, StorageStrategy, UploadedFile];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
