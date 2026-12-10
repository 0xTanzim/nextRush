import { createApp } from 'nextrush';
import { registerModuleAsync } from 'nextrush/class';
import { RootSandboxModule } from './modules/root.module.js';

const app = createApp();
export const registered = await registerModuleAsync(app, RootSandboxModule);
