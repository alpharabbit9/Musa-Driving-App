# Deployment and Operations

> This page is the general policy. What is actually built (OVHcloud servers with Docker Compose and
> Caddy, Neon, R2, GitHub Actions) and how to set it up step by step is in
> [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md); every variable is in
> [ENVIRONMENT.md](ENVIRONMENT.md); the pre-beta test is [BETA_CHECKLIST.md](BETA_CHECKLIST.md).

## 1. Deployable components

- Next.js web application.
- Express.js API.
- BullMQ worker process.
- PostgreSQL.
- Redis.
- LiveKit (managed service or separately operated deployment).

The API and worker can share one repository and build artifact, but should run as independent processes.

## 2. Environments

Maintain isolated:

- Development.
- Staging.
- Production.

Each environment should have separate database credentials, Redis credentials, LiveKit credentials, SMS/push credentials, domains and secrets. Never use production personal data in development without an approved anonymization process.

## 3. Containerization

Use Docker for reproducible API and worker runtime environments. Pin runtime/base image versions, run as a non-root user, use a minimal production image and provide health checks. Keep secrets out of Docker images and build arguments.

## 4. Configuration

Validate environment variables at startup using Zod. Fail fast when required configuration is missing or malformed.

Example configuration categories:

```text
NODE_ENV
PORT
DATABASE_URL
REDIS_URL
ACCESS_TOKEN_SECRET / signing configuration
REFRESH_TOKEN_HASH_SECRET
OTP_HASH_SECRET
SMS_PROVIDER credentials
LIVEKIT_URL
LIVEKIT_API_KEY
LIVEKIT_API_SECRET
FCM/APNs credentials
SENTRY_DSN
WEB_ALLOWED_ORIGINS
```

Use a managed secret store or platform secret facility. The names above are illustrative; choose a consistent secret-management approach. Never commit real values.

## 5. Database operations

- Use Prisma migrations as the schema change authority.
- Run migrations as a controlled release step.
- Back up PostgreSQL automatically.
- Test restoration regularly.
- Configure connection pooling based on deployment topology.
- Monitor slow queries and pool saturation.
- Use least-privilege database users.
- Avoid destructive migrations without a reviewed rollout plan.

For high-availability or zero-downtime changes, use expand-and-contract migrations: add compatible schema, deploy compatible code, backfill, then remove obsolete schema in a later release.

## 6. CI/CD

Recommended pipeline:

1. Install from lockfile.
2. Lint and format checks.
3. Type-check.
4. Unit tests.
5. Integration tests with disposable PostgreSQL/Redis.
6. Authorization and security tests.
7. Build API, worker and web.
8. Dependency/security scan.
9. Deploy to staging.
10. Run smoke tests.
11. Promote to production with rollback strategy.

## 7. Health and monitoring

API endpoints:

- `/health`: process health, no sensitive detail.
- `/ready`: readiness including required dependencies.

Monitor:

- API availability, latency and error rate.
- PostgreSQL connections, query latency and storage.
- Redis health, memory and eviction.
- BullMQ queue depth and oldest job.
- LiveKit connection/webhook health.
- OTP provider delivery failures.
- Meeting join-token authorization failures.
- Attendance reconciliation backlog.

Do not expose dependency credentials or internal topology through public health endpoints.

## 8. Graceful shutdown

On shutdown:

- Stop accepting new API requests.
- Finish or safely abort in-flight work.
- Stop worker polling and allow active jobs to complete or retry.
- Close database and Redis connections.
- Flush structured logs.
- Respect the platform's termination grace period.

## 9. Capacity and load testing

The expected meeting size is 100–150 participants. Test API and media separately:

- API load for login, meeting lists and join-token requests.
- Concurrent meeting creation and joins.
- PostgreSQL connection pool behavior.
- Redis rate-limit and queue behavior.
- LiveKit publisher/subscriber patterns, screen sharing and reconnects.
- Multiple concurrent meetings and mobile network conditions.

Use k6 for HTTP load testing and LiveKit/provider-specific tools for media load tests.

## 10. Recovery and release safety

Define backup retention, recovery-point objective (RPO), recovery-time objective (RTO), rollback process and incident ownership before production. Test restore and rollback procedures. Do not claim production readiness solely because a deployment succeeds.
