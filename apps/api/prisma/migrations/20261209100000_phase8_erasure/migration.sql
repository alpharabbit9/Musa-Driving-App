-- UK GDPR erasure (plan.md Phase 8): when a deactivated or rejected account's personal data
-- was erased. The row stays so classes and audit history keep pointing at it.
ALTER TABLE "users" ADD COLUMN "erased_at" TIMESTAMPTZ(3);

-- An erased account has no name and stays closed.
ALTER TABLE "users"
  ADD CONSTRAINT "users_erased_ck"
  CHECK ("erased_at" IS NULL OR ("name" IS NULL AND "status" IN ('DEACTIVATED', 'REJECTED')));
