# ADR-009: Hosting on Free Tiers in London for the First Six Months

- **Status:** Proposed (providers confirmed on sign-up day in Phase 8)
- **Date:** 2026-12-08
- **Changed 2026-12-16:** the Oracle VM is replaced by a paid OVHcloud VPS in Germany (Oracle halved its free allowance and
  was often out of capacity), and video has its own server ([ADR-010](ADR-010-video-hosting.md)). The rest stands.

## Context

The client is in London, with about 150–200 members; testers are also in Bangladesh. The product owner wants free providers for roughly six months, then a review based on real traffic (plan.md D7, D9). UK GDPR applies. ADR-001 (modular monolith + worker) and ADR-004 (PostgreSQL as source of truth) set the shape of the system.

## Decision

| Need | Provider | Region |
| --- | --- | --- |
| PostgreSQL | Neon free plan (pooled URL for the app, direct URL for migrations) | AWS London `aws-eu-west-2` |
| API, worker, Redis, HTTPS | Oracle Cloud Always Free VM running Docker Compose (API, worker, Redis, Caddy) | `uk-london-1` |
| Files and database backups | Cloudflare R2, private buckets | EU jurisdiction |
| Push notifications | Firebase Cloud Messaging (APNs for iOS) | Google-managed |
| Errors and uptime | Sentry free plan + a free uptime monitor | — |
| SMS one-time codes | A UK-capable provider (paid per message) | — |
| Video (Phase 9+) | LiveKit Cloud Build plan for testing only; production plan decided in Phase 9 | — |

Everything runs in Docker, so moving to a paid host later means changing environment variables and running a database export and import.

## Rules for staying inside the free limits

1. No constant database polling. Reminders are BullMQ delayed jobs; the outbox sweep runs about every 15 minutes.
2. `/health` never touches the database; only `/ready` does, and it is called rarely.
3. Short-lived caching of non-sensitive reads; authorization decisions still read PostgreSQL.
4. A weekly job alerts at about 70% of Neon's monthly compute.
5. A nightly `pg_dump` to R2 with 30-day retention and a tested restore, because Neon's free restore window is short.
6. Redis runs on the VM with AOF persistence and `noeviction`, not on a serverless Redis with a command quota.

## Consequences

### Positive

- Near-zero hosting cost during the beta and first months.
- All data stays in London or the EU.
- No lock-in: every component can move to a paid plan independently.

### Negative

- Free tiers have no uptime guarantee; Neon pauses an idle database (a cold start of about a second).
- One VM is a single point of failure for the API, worker and Redis; backups and a documented rebuild procedure are required.
- Oracle's free capacity in London is not guaranteed at sign-up.
- SMS, app-store accounts and real video classes are not free.

## Alternatives considered

### Supabase for database and files

Viable, but its free projects pause after a week of inactivity and it overlaps with the custom API. Neon + R2 keeps the database and file storage independent.

### Paid managed hosting from day one

Deferred to the six-month review, when real usage numbers exist.

## Review trigger

Re-evaluate at six months, or earlier if Neon compute passes 70% for two consecutive weeks, the VM's memory is regularly above 80%, or video classes move to production.
