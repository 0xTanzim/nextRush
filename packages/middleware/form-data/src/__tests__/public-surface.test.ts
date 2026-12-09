import { describe, expect, expectTypeOf, it } from 'vitest';
import * as formDataApi from '../index';
import type { DiskStorageOptions, FileInfo, FormDataErrorCode, FormDataField, FormDataLimits, FormDataOptions, FormDataState, ParsedResult, ScanResult, StorageResult, StorageStrategy, UploadedFile } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(formDataApi).sort();

    const expectedRuntime = [
      'formData',
      'DiskStorage',
      'MemoryStorage',
      'parseMultipart',
      'BoundaryScanner',
      'FormDataError',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [DiskStorageOptions, ParsedResult, ScanResult, FileInfo, FormDataErrorCode, FormDataField, FormDataLimits, FormDataOptions, FormDataState, StorageResult, StorageStrategy, UploadedFile];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
