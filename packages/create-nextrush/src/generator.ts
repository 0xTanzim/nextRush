import {
  generateClassBased,
  generateDenoJson,
  generateEnvDts,
  generateEnvFiles,
  generateExampleFiles,
  generateFull,
  generateFunctional,
  generateGitignore,
  generatePackageJson,
  generatePresetFiles,
  generateAgentsMd,
  generateReadme,
  generateServerEntrypoint,
  generateTsconfig,
  generateYarnrc,
} from './templates/index.js';
import type { FileMap, ProjectOptions } from './types.js';

export function generateProject(options: ProjectOptions): FileMap {
  const files: FileMap = new Map();

  files.set('tsconfig.json', generateTsconfig(options));
  files.set('package.json', generatePackageJson(options));
  files.set('src/env.d.ts', generateEnvDts(options));
  files.set('.gitignore', generateGitignore());

  for (const envFile of generateEnvFiles()) {
    files.set(envFile.path, envFile.content);
  }

  if (options.packageManager === 'yarn') {
    files.set('.yarnrc.yml', generateYarnrc());
  }

  // capability-exempt: scaffolding tool emits runtime-specific project files from user choice
  if (options.runtime === 'deno') {
    files.set('deno.json', generateDenoJson(options));
  }

  const styleFiles = generateStyleFiles(options);
  for (const [path, content] of styleFiles) {
    files.set(path, content);
  }
  files.set('src/index.ts', generateServerEntrypoint(options));
  files.set('AGENTS.md', generateAgentsMd(options));

  for (const [path, content] of generatePresetFiles(options)) {
    files.set(path, content);
  }

  for (const [path, content] of generateExampleFiles(options)) {
    files.set(path, content);
  }

  files.set('README.md', generateReadme(options, files));

  return files;
}

function generateStyleFiles(options: ProjectOptions): FileMap {
  switch (options.style) {
    case 'functional':
      return generateFunctional(options);
    case 'class-based':
      return generateClassBased(options);
    case 'full':
      return generateFull(options);
  }
}
