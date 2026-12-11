-- Phase 7: notifications, announcements and push preferences (plan.md Phase 7).
-- CreateEnum
CREATE TYPE "AnnouncementAudience" AS ENUM ('EVERYONE', 'STUDENTS', 'INSTRUCTORS', 'GROUP');

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "announcement_id" UUID,
ADD COLUMN     "dedupe_key" VARCHAR(200);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "push_announcements" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "push_class_changes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "push_class_reminders" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL,
    "group_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatched_at" TIMESTAMPTZ(3),
    "recipient_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "announcements_created_idx" ON "announcements"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_uq" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_announcement_idx" ON "notifications"("announcement_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- An announcement to a group names the group; the others name none.
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_group_audience_ck"
  CHECK ((audience = 'GROUP') = (group_id IS NOT NULL));
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_recipient_count_ck"
  CHECK (recipient_count >= 0);
