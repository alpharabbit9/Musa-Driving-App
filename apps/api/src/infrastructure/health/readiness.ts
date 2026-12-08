/**
 * A dependency the API needs before it can serve traffic (database, Redis, ...).
 * `check` resolves when healthy and rejects otherwise.
 */
export interface ReadinessCheck {
  name: string;
  check: () => Promise<void>;
}

export interface ReadinessResult {
  ready: boolean;
  checks: { name: string; ok: boolean; error?: string; durationMs: number }[];
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

export async function runReadinessChecks(
  checks: ReadinessCheck[],
  timeoutMs = 2000,
): Promise<ReadinessResult> {
  const results = await Promise.all(
    checks.map(async ({ name, check }) => {
      const started = performance.now();
      try {
        await withTimeout(check(), timeoutMs);
        return { name, ok: true, durationMs: Math.round(performance.now() - started) };
      } catch (err) {
        return {
          name,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Math.round(performance.now() - started),
        };
      }
    }),
  );
  return { ready: results.every((result) => result.ok), checks: results };
}
