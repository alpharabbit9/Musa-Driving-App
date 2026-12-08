# ADR-001: Adopt a Modular Monolith

- **Status:** Accepted as the initial architecture
- **Date:** 2026-12-07

## Context

The platform requires identity, approvals, courses, groups, instructor assignments, meetings, access control, attendance, notifications and administration. These domains have clear boundaries, but the expected initial scale does not justify the operational complexity of independently deployed microservices.

## Decision

Build one TypeScript/Express API as a modular monolith. Organize code by business domain, with each module owning routes, controllers, services, repositories, validation, policy and tests. Run asynchronous processing in a separate worker process using BullMQ and Redis.

## Consequences

### Positive

- Simpler deployment and local development.
- Easier transactions across related domains.
- Clear domain boundaries without distributed transactions.
- Lower operational overhead.
- Modules can be extracted later if evidence supports it.

### Negative

- Modules share one runtime and deployment lifecycle.
- Poorly enforced boundaries can lead to tight coupling.
- API scaling and worker scaling require process-level deployment configuration.

## Alternatives considered

### Microservices from the start

Rejected because service discovery, distributed tracing, inter-service security, network failure handling and distributed data consistency would add complexity without a demonstrated need.

### Unstructured monolith

Rejected because global controllers/services/models folders can become difficult to navigate and allow business domains to become coupled.

## Guardrails

- Modules must not reach into another module's private repository directly.
- Cross-module operations should use explicit service interfaces.
- Keep shared utilities small and generic.
- Use events/outbox for asynchronous side effects.
- Revisit this decision when scaling, team ownership or deployment requirements justify extraction.
