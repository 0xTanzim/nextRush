#!/usr/bin/env node
import { legacyDevCli } from '../dist/cli.js';

legacyDevCli(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
