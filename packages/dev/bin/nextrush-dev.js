#!/usr/bin/env node
import { devCli } from '../dist/cli.js';

devCli(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
