/**
 * Fail-closed authorization for the preview-only database seed.
 *
 * Vercel Preview may run NODE_ENV=production, so NODE_ENV is never sufficient.
 * PAIRFI_DATA_MODE must be set explicitly — the app's dataMode() helper defaults
 * to "demo" on 31337/46630 and must not authorize writes by itself.
 */

export const PREVIEW_SEED_ALLOW_ENV = "PAIRFI_ALLOW_PREVIEW_SEED";
export const PREVIEW_SEED_MODE_ENV = "PAIRFI_DATA_MODE";
export const PREVIEW_SEED_REQUIRED_ALLOW_VALUE = "true";
export const PREVIEW_SEED_REQUIRED_MODE_VALUE = "demo";

export type PreviewSeedAuthorization =
  | { ok: true }
  | { ok: false; reason: string };

function explicitMode(env: Record<string, string | undefined>): string {
  return (env[PREVIEW_SEED_MODE_ENV] ?? "").trim().toLowerCase();
}

export function evaluatePreviewSeedAuthorization(
  env: Record<string, string | undefined>,
): PreviewSeedAuthorization {
  if (env[PREVIEW_SEED_ALLOW_ENV] !== PREVIEW_SEED_REQUIRED_ALLOW_VALUE) {
    return {
      ok: false,
      reason: `${PREVIEW_SEED_ALLOW_ENV} must be exactly "${PREVIEW_SEED_REQUIRED_ALLOW_VALUE}". Seed aborted without writing.`,
    };
  }
  if (explicitMode(env) !== PREVIEW_SEED_REQUIRED_MODE_VALUE) {
    return {
      ok: false,
      reason: `${PREVIEW_SEED_MODE_ENV} must be set explicitly to "${PREVIEW_SEED_REQUIRED_MODE_VALUE}". Seed aborted without writing.`,
    };
  }
  if ((env.VERCEL_ENV ?? "").trim().toLowerCase() === "production") {
    return {
      ok: false,
      reason: "VERCEL_ENV=production is not allowed for preview seed. Seed aborted without writing.",
    };
  }
  return { ok: true };
}

export function assertPreviewSeedAuthorized(env: Record<string, string | undefined> = process.env): void {
  const result = evaluatePreviewSeedAuthorization(env);
  if (!result.ok) {
    throw new Error(result.reason);
  }
}

/** Postgres URL presence check only. Does not classify Neon preview vs production hosts. */
export function evaluatePreviewSeedDatabaseUrl(url: string | undefined): PreviewSeedAuthorization {
  const value = (url ?? "").trim();
  if (!value) {
    return { ok: false, reason: "DATABASE_URL is required for preview seed. Seed aborted without writing." };
  }
  if (!/^postgres(ql)?:\/\//i.test(value)) {
    return { ok: false, reason: "DATABASE_URL must be a postgres:// URL. Seed aborted without writing." };
  }
  return { ok: true };
}

export function assertSafePreviewDatabaseUrl(url: string | undefined): void {
  const result = evaluatePreviewSeedDatabaseUrl(url);
  if (!result.ok) {
    throw new Error(result.reason);
  }
}
