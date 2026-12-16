-- Join-a-class website and class links (plan.md Phase 13, ADR-011).

-- Finding a class by its code alone, and showing a code to its hosts again (ADR-007 amendment).
-- Both are null for codes made before this change: hosts make a new code to get a link.
ALTER TABLE "meeting_access_codes"
  ADD COLUMN "lookup_hash" CHAR(64),
  ADD COLUMN "code_cipher" VARCHAR(80);

CREATE UNIQUE INDEX "meeting_access_codes_active_lookup_uq"
  ON "meeting_access_codes" ("lookup_hash") WHERE (revoked_at IS NULL);

-- Website sessions (ADR-002 and ADR-006 amendments): a closed browser must not lock someone out
-- of the app, so a website session that hasn't refreshed for 30 minutes can be replaced.
CREATE TYPE "SessionClient" AS ENUM ('APP', 'WEB');
ALTER TABLE "sessions"
  ADD COLUMN "client" "SessionClient" NOT NULL DEFAULT 'APP',
  ADD COLUMN "last_refreshed_at" TIMESTAMPTZ(3);
