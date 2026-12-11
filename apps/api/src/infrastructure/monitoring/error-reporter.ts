import * as Sentry from '@sentry/node';
import type { ErrorEvent, EventHint } from '@sentry/node';

/**
 * Error reporting (plan.md Phase 8: Sentry, data scrubbed). Only unexpected failures are sent:
 * 5xx answers and jobs that failed for good. Nothing personal leaves the server: no request
 * bodies, headers, cookies or query strings, no user apart from the internal id, and phone
 * numbers and sign-in or join codes are masked in messages.
 */

export interface ErrorReporter {
  readonly enabled: boolean;
  capture(err: unknown, context?: Record<string, string | number | boolean | null>): void;
  warn(message: string, context?: Record<string, string | number | boolean | null>): void;
  /** Sends what's queued; call before the process exits. */
  flush(timeoutMs?: number): Promise<void>;
}

export const noopErrorReporter: ErrorReporter = {
  enabled: false,
  capture: () => undefined,
  warn: () => undefined,
  flush: () => Promise.resolve(),
};

export interface SentrySettings {
  dsn: string;
  /** `staging`, `production`, ... */
  environment: string;
  release?: string | undefined;
  /** `api` or `worker`, as a tag. */
  process: string;
}

const PHONE = /\+?\d[\d\s-]{8,16}\d/g;
const CODE = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b|\b\d{6}\b/g;

/** Masks phone numbers and codes in free text. */
export function scrubText(text: string): string {
  return text.replace(PHONE, '[number]').replace(CODE, '[code]');
}

/** Removes everything personal from an event before it is sent. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    event.request = {
      ...(event.request.method ? { method: event.request.method } : {}),
      // The path only: query strings and ids in them stay on the server.
      ...(event.request.url ? { url: event.request.url.split('?')[0] } : {}),
    };
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : {};
  if (event.message) event.message = scrubText(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubText(exception.value);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .filter((crumb) => crumb.category !== 'console')
      .map((crumb) => ({
        ...crumb,
        ...(crumb.message ? { message: scrubText(crumb.message) } : {}),
        data: undefined,
      }));
  }
  delete event.extra;
  return event;
}

export function createSentryReporter(settings: SentrySettings): ErrorReporter {
  Sentry.init({
    dsn: settings.dsn,
    environment: settings.environment,
    ...(settings.release ? { release: settings.release } : {}),
    // Collect nothing about people or requests; scrubEvent removes anything left over.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    // Errors only: performance tracing would use up the free plan's quota for little gain.
    tracesSampleRate: 0,
    initialScope: { tags: { process: settings.process } },
    beforeSend: (event: ErrorEvent, _hint: EventHint) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => (crumb.category === 'console' ? null : crumb),
  });

  return {
    enabled: true,
    capture: (err, context) => {
      Sentry.withScope((scope) => {
        if (context) scope.setTags(context);
        Sentry.captureException(err);
      });
    },
    warn: (message, context) => {
      Sentry.withScope((scope) => {
        if (context) scope.setTags(context);
        scope.setLevel('warning');
        Sentry.captureMessage(scrubText(message));
      });
    },
    flush: async (timeoutMs = 2000) => {
      await Sentry.flush(timeoutMs);
    },
  };
}

export function createErrorReporter(
  env: { SENTRY_DSN?: string | undefined; DEPLOY_ENV: string; SENTRY_RELEASE?: string | undefined },
  process: string,
): ErrorReporter {
  if (!env.SENTRY_DSN) return noopErrorReporter;
  return createSentryReporter({
    dsn: env.SENTRY_DSN,
    environment: env.DEPLOY_ENV,
    release: env.SENTRY_RELEASE,
    process,
  });
}
