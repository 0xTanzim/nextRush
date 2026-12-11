import { Module, Service, type OnInit, type OnRequestEnd, type OnShutdown } from 'nextrush/class';

export interface AuditEvent {
  readonly action: string;
  readonly detail: string;
  readonly correlationId: string;
}

export class AuditStore implements OnInit, OnShutdown {
  readonly events: AuditEvent[] = [];
  initCount = 0;
  shutdownCount = 0;
  requestDisposals = 0;

  onInit(): void {
    this.initCount++;
  }

  onShutdown(): void {
    this.shutdownCount++;
  }

  record(event: AuditEvent): void {
    this.events.push(event);
  }

  markRequestDisposed(): void {
    this.requestDisposals++;
  }
}
Service()(AuditStore);

export class RequestCorrelation implements OnRequestEnd {
  static inject = [AuditStore] as const;
  private static seq = 0;

  readonly id: string;
  readonly tags: string[] = [];

  constructor(private readonly audit: AuditStore) {
    RequestCorrelation.seq++;
    this.id = `req-${String(RequestCorrelation.seq)}`;
  }

  tag(value: string): void {
    this.tags.push(value);
  }

  onRequestEnd(): void {
    this.audit.markRequestDisposed();
  }
}
Service({ scope: 'request' })(RequestCorrelation);

export class InternalAuditSecret {
  readonly secret = 'private-module-secret';
}
Service()(InternalAuditSecret);

export class AuditModule {}
Module({
  providers: [AuditStore, RequestCorrelation, InternalAuditSecret],
  exports: [AuditStore, RequestCorrelation],
})(AuditModule);
