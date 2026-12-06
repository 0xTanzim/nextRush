# Delta for graceful-shutdown

## ADDED Requirements

### Requirement: Bounded telemetry flush and worker termination on shutdown
When telemetry is attached to an application, `app.onClose()` SHALL flush pending telemetry batches within a bounded `2–3 s` deadline (`clearTimeout` in `finally`), `.unref()` all background flush/watchdog intervals so they never pin the event loop, and cleanly terminate any spawned Telemetry Worker Thread.

#### Scenario: Shutdown with a blackholed OTLP collector
- **GIVEN** a running application with `@nextrush/otel` exporting to an unresponsive collector
- **WHEN** `SIGTERM` triggers `app.close()`
- **THEN** the telemetry shutdown hook SHALL abort the stalled export at the bounded flush deadline, terminate the worker thread, and allow the process to exit cleanly
