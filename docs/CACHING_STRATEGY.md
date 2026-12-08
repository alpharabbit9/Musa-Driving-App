# Caching Strategy

## 1. Principle

Redis is a supporting infrastructure component, not a second authoritative database. PostgreSQL remains the source of truth for users, roles, enrollment, meetings, attendance and audit records.

Cache only when a measurable performance or coordination need exists.

## 2. Initial cache policy

| Data | Cache? | Guidance |
|---|---|---|
| Public/static course catalog | Possibly | Short TTL and invalidation on change |
| User profile | Possibly | Short TTL; invalidate on update |
| Group details | Possibly | TTL plus explicit invalidation |
| Upcoming meetings | Possibly | Short TTL; invalidate on schedule changes |
| Meeting state | Carefully | Event-driven invalidation; avoid stale join decisions |
| User permissions/enrollment | Avoid initially for authorization | Read PostgreSQL for sensitive access decisions |
| OTP challenge | Redis or PostgreSQL | Must support atomic one-time consumption and expiry |
| Rate-limit counters | Yes | Atomic counters with expiry |
| Attendance intervals | No general cache initially | PostgreSQL authority |
| Audit logs | No | PostgreSQL authority |
| LiveKit tokens | No | Generate on demand |
| Join-code hashes | No general cache initially | Validate against durable state |

## 3. Cache key convention

```text
user:profile:{userId}
course:details:{courseId}
group:details:{groupId}
meeting:summary:{meetingId}
rl:{category}:{identifier}
```

Use namespaced keys and explicit TTLs. Never allow temporary data to accumulate indefinitely.

## 4. Invalidation

When a student is removed from a group:

1. Update enrollment status in PostgreSQL.
2. Commit the transaction.
3. Invalidate relevant read caches.
4. Ensure subsequent meeting authorization reads current enrollment state.
5. Revoke or deny future meeting access as applicable.

For security-sensitive meeting authorization, query PostgreSQL initially rather than relying on potentially stale permission caches.

## 5. Cache consistency

- Use explicit invalidation after successful writes.
- Consider versioned keys or short TTLs for less sensitive read models.
- Do not update cache before the database transaction commits.
- Do not let cache failure corrupt a successful database write.
- Treat cache misses as normal.
- Measure hit ratio, latency and invalidation failures.

## 6. Redis responsibility boundaries

Redis may support cache, rate limiting and BullMQ. Use separate key prefixes and sensible memory/eviction policies. Queue data must not be evicted as if it were disposable cache data; configure Redis persistence/availability and deployment topology to match BullMQ's reliability needs.
