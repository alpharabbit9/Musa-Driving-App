-- Attendance processing (plan.md Phase 11).

-- When a class's attendance summaries were last worked out. Null until the class has ended and
-- the attendance sweep has finalised it.
ALTER TABLE "meetings" ADD COLUMN "attendance_calculated_at" TIMESTAMPTZ(3);

-- One interval per LiveKit connection (participant SID): a repeated or late "joined" event can't
-- open a second interval for the same connection.
CREATE UNIQUE INDEX "attendance_sessions_participant_sid_uq" ON "attendance_sessions"("provider_participant_sid") WHERE "provider_participant_sid" IS NOT NULL;
