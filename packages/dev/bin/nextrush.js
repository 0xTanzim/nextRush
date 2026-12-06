#!/usr/bin/env node
import { cli } from '../dist/cli.js';

cli().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
