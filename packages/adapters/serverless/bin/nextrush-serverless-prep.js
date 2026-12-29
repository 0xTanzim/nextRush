#!/usr/bin/env node

import { prepareServerlessPackage } from '../dist/index.js';

const HELP = `Usage:
  nextrush-serverless-prep [outDir] [entryName]

Prepare a build directory for serverless deploys by writing package.json
{"type": "module"} and a dual-entry .mjs bridge.

Arguments:
  outDir       Output directory (default: dist)
  entryName    Entry basename (default: index)

Options:
  -h, --help   Show this help
`;

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const unknown = args.find((arg) => arg.startsWith('-'));
if (unknown) {
  console.error(`[nextrush/serverless] Unknown option "${unknown}".`);
  console.error('Run nextrush-serverless-prep --help.');
  process.exit(1);
}

const outDir = args[0] || 'dist';
const entryName = args[1] || 'index';

try {
  const result = await prepareServerlessPackage({ outDir, entryName, verbose: true });
  console.log(`[nextrush/serverless] Packaging prepared successfully:`);
  console.log(`  ✔ ${result.packageJsonPath} ("type": "module")`);
  console.log(`  ✔ ${result.bridgePath} (dual-entry bridge)`);
} catch (err) {
  console.error(`[nextrush/serverless] Packaging failed:`, err);
  process.exit(1);
}
