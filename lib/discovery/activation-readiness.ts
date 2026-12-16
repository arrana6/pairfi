/**
 * Checks that sit in front of writer activation.
 * The migration flag still refuses startup first. Metric-cursor confirmation
 * is a read-only probe of public."DiscoveryMetricCursor", not a boolean an
 * entry point can pass. This module does not open a socket by itself.
 */

export class ActivationRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActivationRefused";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Statements issued by the startup probe, in order. None create or mutate a table. */
export const METRIC_CURSOR_PREFLIGHT_STATEMENTS = [
  "SET default_transaction_read_only = on",
  "BEGIN READ ONLY",
  "SELECT 1 AS readable FROM public.\"DiscoveryMetricCursor\" LIMIT 0",
  "ROLLBACK",
] as const;

export type MetricCursorQuery = {
  query(sql: string): Promise<unknown>;
};

/** A caller boolean is not evidence. Startup rejects the property before any probe. */
export function rejectCallerMetricCursor(hooks: object): void {
  if ("metricCursor" in hooks) {
    throw new ActivationRefused(
      "A caller-supplied metricCursor boolean cannot confirm DiscoveryMetricCursor. Refusing writer activation.",
    );
  }
}

/** A caller callback is not a probe. Startup always issues the read-only SELECT itself. */
export function rejectCallerMetricCursorPreflight(hooks: object): void {
  if ("preflight" in hooks) {
    throw new ActivationRefused(
      "A caller-supplied metric-cursor preflight cannot replace the read-only DiscoveryMetricCursor probe. Refusing writer activation.",
    );
  }
}

export function classifyMetricCursorFailure(error: unknown): ActivationRefused {
  const code = typeof error === "object" && error != null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (code === "42P01" || /does not exist/i.test(message)) {
    return new ActivationRefused("DiscoveryMetricCursor is absent. Refusing writer activation.");
  }
  if (code === "42501" || /permission denied/i.test(message)) {
    return new ActivationRefused("DiscoveryMetricCursor is not readable by this role. Refusing writer activation.");
  }
  if (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "57P01" ||
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|getaddrinfo|the database system is|Connection terminated|connect ECONNREFUSED|password authentication failed|database ".+" does not exist/i.test(message)
  ) {
    return new ActivationRefused("Discovery database is unavailable. Refusing writer activation.");
  }
  return new ActivationRefused("DiscoveryMetricCursor could not be confirmed. Refusing writer activation.");
}

/**
 * Read-only existence and SELECT probe. The caller must already be one session.
 * SET keeps the session read-only; the transaction is rolled back.
 */
export async function verifyDiscoveryMetricCursor(client: MetricCursorQuery): Promise<void> {
  try {
    await client.query(METRIC_CURSOR_PREFLIGHT_STATEMENTS[0]);
    await client.query(METRIC_CURSOR_PREFLIGHT_STATEMENTS[1]);
    await client.query(METRIC_CURSOR_PREFLIGHT_STATEMENTS[2]);
  } catch (error) {
    await client.query(METRIC_CURSOR_PREFLIGHT_STATEMENTS[3]).catch(() => undefined);
    throw classifyMetricCursorFailure(error);
  }
  await client.query(METRIC_CURSOR_PREFLIGHT_STATEMENTS[3]);
}
