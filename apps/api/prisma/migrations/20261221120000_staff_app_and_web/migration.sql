-- Instructors and admins may be signed in on the app and the website together: one of each.
-- Students keep one session across both (ADR-002 amendment, 2026-12-21).
ALTER TABLE "sessions" ADD COLUMN "staff" BOOLEAN NOT NULL DEFAULT false;

-- Students (and staff sessions from before this change): at most one, wherever it is.
DROP INDEX "sessions_one_active_per_user_uq";
CREATE UNIQUE INDEX "sessions_one_active_per_user_uq" ON "sessions"("user_id") WHERE (revoked_at IS NULL AND NOT staff);

-- Everyone: at most one in the app and one on the website.
CREATE UNIQUE INDEX "sessions_one_active_per_client_uq" ON "sessions"("user_id", "client") WHERE (revoked_at IS NULL);
