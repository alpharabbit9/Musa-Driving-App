# ADR-005: One Flutter App for Students, Instructors and Admins

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

The PRD (§7.4) planned separate administrator web screens. The product owner has since decided that the mobile app is "home for all": students, instructors and admins all use it. Instructors teach and screen-share from a phone or tablet, and admins can do every instructor job, platform-wide (plan.md D2, D3, D5).

The public website (Phase 13) is a later, separate project and is not an admin console.

## Decision

Build a single Flutter app (Android and iOS) for all three roles. After sign-in, the API returns the user's roles and the app routes them to the matching shell:

- **Student:** dashboard, meetings, notifications, profile.
- **Instructor:** the student areas plus their assigned groups and meetings.
- **Admin:** everything an instructor can do, for every group, plus approvals, users, courses, groups, enrollments, assignments, notifications, settings, sessions and activity logs.

The app only decides what to show. Every permission is enforced again by the API's policy layer (AUTHORIZATION.md), so hiding a button is never the security control.

## Implementation requirements

- GoRouter redirects on account state (`PENDING_APPROVAL`, `REJECTED`, `SUSPENDED`, `DEACTIVATED`) and role before any protected route renders.
- Role shells share one design system and component library; there is no separate admin theme.
- Admin screens are designed for phone first and must also work on tablets (wider layouts, no fixed widths).
- Admin-only code ships in the same binary, so the binary contains no secrets and no admin-only endpoints are protected by obscurity.
- Destructive admin actions use the confirmation dialog with a label that names the action.

## Consequences

### Positive

- One codebase, one release process and one design system for every user.
- Instructors and admins can manage classes from the device they teach on.
- No second front end to build before launch; the website can stay marketing-only.

### Negative

- Dense admin tasks (long user lists, logs) are harder on a phone than on a desktop browser; screens need search, filters and pagination from the start.
- The app binary is larger, and app-store review sees admin features.
- An app-store release is needed to ship admin fixes, unless the change is server-side.

## Alternatives considered

### Separate admin web console

Rejected by the product owner: the app is the single home for all roles. It can be revisited after launch if admin work grows.

### Separate apps per role

Rejected: three store listings, three release cycles and duplicated code for the same design system.
