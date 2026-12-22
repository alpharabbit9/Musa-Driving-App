# ADR-011: Join-a-Class Website and Class Links

- **Status:** Accepted (plan approved by the product owner, 2026-12-15). Built in Phase 13.
- **Date:** 2026-12-15

## Context

Some students don't have the app. Instructors share classes on WhatsApp and need one message that works for everyone, like Zoom's link and code. The access rule does not change: only approved accounts in the class's group can enter.

## Decision

- A small website in `apps/web` **only for joining a class**: code or link, phone sign-in, asking for approval, pre-join check, class room. It is not a web version of the app.
- Students, instructors and admins can use it. Hosts can also start and end a class there, because the one-device rule (ADR-002) means they can't use the app at the same time.
- One link per class code, `https://join.<domain>/join/<code>`, opens the app where it is installed (Android App Links, iOS Universal Links) and the website otherwise.
- The API makes every access decision with the same `checkJoin()` the app uses. Links and codes grant nothing by themselves.
- Next.js exported as static files and served by the existing Caddy server on `join.<domain>`, which also proxies the API paths the site needs. One address means no cross-site cookies.

## Consequences

### Positive

- One message works with or without the app, on phones and computers.
- Hosts can share slides from a laptop.
- No new hosting service or cost.

### Negative

- Each website sign-in costs one SMS.
- Links need a real domain. Opening the iPhone app from a link also needs an Apple Developer account; until then the website opens.
- Phone browsers can't share their screen.
- The room's rules exist twice (Dart and TypeScript) and must be kept in step.

## Alternatives considered

### Vercel

Its free plan is for personal, non-commercial use, and a separate address would complicate cookies.

### App and website signed in together

Recommended for convenience, but the product owner chose to keep one device at a time.

### Joining as a guest

Rejected: only approved accounts may enter a class.

## Amendment: the admin pages (2026-12-21, approved)

- The website also has every admin control in the app, under `/admin`, for admins only. For students and instructors it stays a place to join and run a class.
- The limit is in the API, not the pages. A website session without the admin role can only call the paths in `apps/api/src/shared/auth/website-access.ts`; anything else is 403. It is an allow list, so a new route is closed to the website until someone adds it.
- `/admin/*` is one static page. Caddy serves `admin.html` for every address under it and passes the admin API paths on.
- Addresses hold ids only, never names, numbers or searches.
- "App and website signed in together" is now allowed for staff ([ADR-002](ADR-002-session-management.md)).
