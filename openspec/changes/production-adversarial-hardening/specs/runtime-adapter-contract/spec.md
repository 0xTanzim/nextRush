# Spec Delta

## MODIFIED Requirements

### Requirement: A request is never left unanswered

When the error path itself fails to produce a response, the framework SHALL supply a minimal 500
response rather than leaving the request unanswered. This SHALL hold for the application error
handler, for every adapter's response finalizer, and for the Web response builder, so no
configuration and no handler bug can produce a hanging socket or an empty body. The default error
responder MUST also serialize hostile error payloads — `BigInt` values, circular references,
throwing `toJSON()` implementations, and throwing getters — without itself throwing, and MUST
preserve the intended status and body for the caught error.

#### Scenario: An error handler that forgets to respond still answers the client

- **WHEN** a custom error handler completes without writing a response
- **THEN** the client receives a 500 with a JSON body

#### Scenario: A failing error handler still answers the client

- **WHEN** the error handler itself throws while writing its response
- **THEN** the framework supplies the minimal 500 body and the client is answered

#### Scenario: No path produces an empty 200

- **WHEN** any of the failure paths above is exercised on any adapter
- **THEN** the status is not 200, the body is not empty, and the response arrives promptly rather
  than after a socket timeout

#### Scenario: Structured error detail is hostile but serializable
- **GIVEN** a thrown error whose exposed detail object contains a `BigInt`, a circular reference, or a throwing getter
- **WHEN** the default error responder serializes it
- **THEN** it SHALL NOT throw, the client SHALL receive the original error status and a JSON body, and the response SHALL NOT degrade to a bodyless response or a generic 500

## ADDED Requirements

### Requirement: Response body suppression and header grammar
The response helpers SHALL suppress the body for `HEAD`, `204`, and `304`, preserve `HEAD` `Content-Length` parity with the equivalent `GET`, and reject invalid status codes and illegal header names or values before the response is committed.

#### Scenario: HEAD, 204, and 304 carry no message body
- **GIVEN** a handler that returns a body for a `HEAD`, `204`, or `304` response
- **WHEN** the response is committed on any adapter
- **THEN** the wire body SHALL be empty, the status SHALL be preserved, and `204`/`304` SHALL NOT carry a body-derived `Content-Length`

#### Scenario: HEAD advertises the GET Content-Length
- **GIVEN** an equivalent `GET` and `HEAD` route returning the same representation
- **WHEN** both are requested
- **THEN** the `HEAD` response SHALL advertise the same `Content-Length` as the `GET` while sending no body

#### Scenario: Invalid status and header input is rejected before commit
- **GIVEN** a response helper call with an out-of-range status, a CRLF-bearing header name or value, or an illegal HTTP token
- **WHEN** the helper is invoked
- **THEN** it SHALL reject or throw before any bytes are committed, and the client SHALL NOT receive a malformed or split response
