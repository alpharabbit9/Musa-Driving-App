import { z } from 'zod';

/** Request and response shapes for the app's version check. Also used for the OpenAPI contract. */

export const PlatformVersionSchema = z
  .object({
    minBuild: z
      .number()
      .int()
      .meta({
        description:
          'The oldest build that may still be used: the number after + in the app version. An ' +
          'older app shows only its update screen. 1 means every build may be used.',
      }),
    updateUrl: z
      .url()
      .nullable()
      .meta({ description: 'Where the app is updated (its store page), or null if not set.' }),
  })
  .meta({ id: 'PlatformVersion' });

export const AppVersionsSchema = z
  .object({ android: PlatformVersionSchema, ios: PlatformVersionSchema })
  .meta({ id: 'AppVersions' });
export type AppVersions = z.infer<typeof AppVersionsSchema>;
