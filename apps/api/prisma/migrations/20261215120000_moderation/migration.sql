-- Host controls (plan.md Phase 11): a host can stop one student using their microphone, camera
-- or screen share for the rest of a class. Kept here, not only in LiveKit, so leaving and
-- joining again doesn't undo it.
ALTER TYPE "MeetingRestrictionType" ADD VALUE 'MIC_BLOCKED';
ALTER TYPE "MeetingRestrictionType" ADD VALUE 'CAMERA_BLOCKED';
ALTER TYPE "MeetingRestrictionType" ADD VALUE 'SCREEN_SHARE_BLOCKED';
