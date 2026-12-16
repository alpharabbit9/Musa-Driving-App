-- The school teaches one course (Driving Theory), so groups no longer belong to a course
-- (product owner, 2026-12-15). Groups, enrolments and instructor assignments are unchanged.
-- Course history in audit_logs stays as it was (append-only).

DROP INDEX "groups_course_status_idx";
ALTER TABLE "groups" DROP CONSTRAINT "groups_course_id_fkey";
ALTER TABLE "groups" DROP COLUMN "course_id";
CREATE INDEX "groups_status_name_idx" ON "groups"("status", "name");

DROP TABLE "courses";
DROP TYPE "CourseStatus";
