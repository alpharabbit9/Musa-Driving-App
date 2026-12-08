# ADR-004: Use PostgreSQL as the Authoritative Database

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The platform has strongly related data: users, roles, OTP challenges, sessions, courses, groups, enrollments, instructor assignments, meetings, access codes, attendance intervals, notifications and audit records. It requires foreign-key integrity, transactions and reliable reporting.

## Decision

Use PostgreSQL as the single authoritative relational database, accessed through Prisma. Redis is a supporting system for cache, rate limiting and BullMQ queues; it is not a second source of truth for core business records.

## Consequences

### Positive

- Relational integrity and foreign-key constraints.
- ACID transactions for multi-step workflows.
- Strong indexing and reporting capabilities.
- Clear source of truth for authorization and attendance evidence.
- Prisma provides typed data access and migration management.

### Negative

- Requires schema/migration discipline.
- Connection pooling must be managed as API and worker instances scale.
- High availability, backups and restoration require operational planning.

## Alternatives considered

### MongoDB as primary database

Not selected because the core domain has relational integrity and transactional relationships that are naturally represented in PostgreSQL.

### Redis as primary data store

Rejected because cache/queue infrastructure should not replace durable relational records and audit history.

## Guardrails

- Use UUIDs for externally referenced entities.
- Enforce unique phone numbers and provider event IDs.
- Preserve attendance intervals.
- Use transactions for related writes.
- Use migrations as the schema authority.
- Add indexes based on real query patterns and inspect with `EXPLAIN ANALYZE`.
- Back up and test restore procedures.
