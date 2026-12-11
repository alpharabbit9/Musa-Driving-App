import type { AppLogger } from '../infrastructure/logger/logger.js';
import type { ErrorReporter } from '../infrastructure/monitoring/error-reporter.js';

/**
 * Neon compute-usage alert (plan.md Phase 8). The free plan includes a fixed number of compute
 * hours a month per project; past it the database is suspended until the month ends. This
 * weekly check reads the project's usage for the current billing period and warns (log +
 * Sentry) once it passes NEON_USAGE_ALERT_PERCENT of NEON_COMPUTE_HOURS_LIMIT, early enough to
 * upgrade or cut usage. Neon's console can email the same alert; this one also reaches Sentry.
 */

const NEON_API = 'https://console.neon.tech/api/v2';

export interface NeonUsageDeps {
  apiKey: string;
  projectId: string;
  limitHours: number;
  alertPercent: number;
  logger: AppLogger;
  reporter: ErrorReporter;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface NeonUsage {
  computeHours: number;
  limitHours: number;
  percent: number;
  periodStart: string | null;
  alerted: boolean;
}

interface NeonProjectResponse {
  project?: {
    compute_time_seconds?: number;
    consumption_period_start?: string;
  };
}

export class NeonUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NeonUsageError';
  }
}

export async function checkNeonUsage(deps: NeonUsageDeps): Promise<NeonUsage> {
  const fetchImpl = deps.fetch ?? fetch;
  const res = await fetchImpl(`${NEON_API}/projects/${encodeURIComponent(deps.projectId)}`, {
    headers: { Authorization: `Bearer ${deps.apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
  });
  if (!res.ok) throw new NeonUsageError(`Neon API answered ${res.status.toString()}`);
  const body = (await res.json()) as NeonProjectResponse;
  const seconds = body.project?.compute_time_seconds;
  if (typeof seconds !== 'number') throw new NeonUsageError('Neon API gave no compute time');

  const computeHours = Math.round((seconds / 3600) * 10) / 10;
  const percent = Math.round((computeHours / deps.limitHours) * 100);
  const alerted = percent >= deps.alertPercent;
  const result: NeonUsage = {
    computeHours,
    limitHours: deps.limitHours,
    percent,
    periodStart: body.project?.consumption_period_start ?? null,
    alerted,
  };
  if (alerted) {
    deps.logger.warn(result, 'Neon compute usage is high');
    deps.reporter.warn('Neon compute usage is high', {
      computeHours,
      limitHours: deps.limitHours,
      percent,
    });
  } else {
    deps.logger.info(result, 'Neon compute usage checked');
  }
  return result;
}
