import { registerHooks } from 'node:module';
import { loadSync, resolveSync } from './swc-hooks.mjs';

registerHooks({ resolve: resolveSync, load: loadSync });
