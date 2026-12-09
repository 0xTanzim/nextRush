import { resolve } from 'node:path';

import { generateProject } from './generator.js';
import type { FileMap, ProjectOptions } from './types.js';

export interface ScaffoldPlan {
  readonly options: ProjectOptions;
  readonly targetDir: string;
  readonly files: FileMap;
  readonly verificationUrl: string;
}

export function resolveScaffoldPlan(options: ProjectOptions): ScaffoldPlan {
  return {
    options,
    targetDir: resolve(options.directory),
    files: generateProject(options),
    verificationUrl: getVerificationUrl(options.style),
  };
}

function getVerificationUrl(style: ProjectOptions['style']): string {
  return style === 'class-based' ? 'http://localhost:8080/api/health' : 'http://localhost:8080/health';
}
