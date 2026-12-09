#!/usr/bin/env node
import { runDevCliLauncher } from '../dist/dev-cli-launcher.js';

runDevCliLauncher(process.argv.slice(2))
  .then((code) => {
    process.exit(code);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
