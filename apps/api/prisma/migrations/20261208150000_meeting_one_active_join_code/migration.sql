-- One active join code per meeting (plan.md A2, ADR-007): rotating revokes the old code and
-- creates a new one in the same transaction; this index makes a second active code impossible.
DROP INDEX IF EXISTS "meeting_access_codes_active_idx";
CREATE UNIQUE INDEX "meeting_access_codes_one_active_uq" ON "meeting_access_codes"("meeting_id") WHERE (revoked_at IS NULL);
