import { z } from 'zod';
import { PersonRefSchema } from '../admin/admin.schemas.js';

/** Request and response shapes for the host controls of a live class (plan.md Phase 11). */

export const participantParams = z.object({ meetingId: z.uuid(), userId: z.uuid() });

export const MediaSourceSchema = z
  .enum(['MICROPHONE', 'CAMERA', 'SCREEN_SHARE'])
  .meta({ id: 'MediaSource' });

export const muteBody = z
  .strictObject({
    source: MediaSourceSchema.default('MICROPHONE'),
  })
  .meta({ id: 'MuteParticipant' });

export const participantPermissionsBody = z
  .strictObject({
    mic: z.boolean().optional(),
    camera: z.boolean().optional(),
    screenShare: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one permission.' })
  .meta({
    id: 'ParticipantPermissionsChange',
    description:
      'false blocks it for this student for the rest of the class, even if they leave and come ' +
      'back. true removes the block; what the class allows students still applies.',
  });

export const removeParticipantBody = z
  .strictObject({
    ban: z
      .boolean()
      .default(false)
      .meta({ description: 'true: they can’t come back into this class.' }),
    reason: z
      .string()
      .trim()
      .max(500, 'Use 500 characters or fewer.')
      .transform((value) => (value.length === 0 ? undefined : value))
      .optional()
      .meta({ description: 'Kept in the activity log. The student doesn’t see it.' }),
  })
  .meta({ id: 'RemoveParticipant' });

export const CapabilitiesSchema = z.object({
  mic: z.boolean(),
  camera: z.boolean(),
  screenShare: z.boolean(),
});

export const ParticipantControlsSchema = z
  .object({
    user: PersonRefSchema,
    banned: z.boolean().meta({ description: 'Removed and can’t come back into this class.' }),
    blocked: CapabilitiesSchema.meta({ description: 'What a host has blocked for them.' }),
    capabilities: CapabilitiesSchema.meta({
      description: 'What they may use now: the class’s settings, less their blocks.',
    }),
  })
  .meta({ id: 'ParticipantControls' });

export const MeetingControlsSchema = z
  .object({
    locked: z.boolean(),
    restricted: z.array(ParticipantControlsSchema).meta({
      description: 'Only the students a host has blocked from something or removed for good.',
    }),
  })
  .meta({ id: 'MeetingControls' });

export const ModerationResultSchema = z
  .object({
    participant: ParticipantControlsSchema,
    inRoom: z.boolean().meta({ description: 'False: they weren’t in the class at the time.' }),
  })
  .meta({ id: 'ModerationResult' });

export const MuteAllResultSchema = z
  .object({
    muted: z.number().int().meta({ description: 'How many microphones were on.' }),
  })
  .meta({ id: 'MuteAllResult' });

export type ParticipantPermissionsBody = z.infer<typeof participantPermissionsBody>;
export type RemoveParticipantBody = z.infer<typeof removeParticipantBody>;
