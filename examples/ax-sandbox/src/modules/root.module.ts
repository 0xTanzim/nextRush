import { Module } from 'nextrush/class';
import { AuditModule } from './audit.module.js';
import { OrdersModule } from './orders.module.js';

export class RootSandboxModule {}
Module({
  imports: [AuditModule, OrdersModule],
})(RootSandboxModule);
