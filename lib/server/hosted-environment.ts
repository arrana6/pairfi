/**
 * Public web/API runtime checks. This module only reads the env object it is
 * given. It does not modify process.env.
 *
 * A public web runtime must fail closed instead of using local fallbacks:
 * - Vercel, when VERCEL is exactly "1". Empty, whitespace, and every other
 *   value stay off. Vercel sets this itself.
 * - AWS Lambda or ECS, when one of the platform variables below is non-blank.
 * - A future public Next.js process on Lightsail, only when the server-only
 *   variable PAIRFI_PUBLIC_WEB_RUNTIME is exactly "1".
 *
 * PAIRFI_PUBLIC_WEB_RUNTIME is private server configuration for that future
 * public web process. Do not give it a NEXT_PUBLIC_ name and do not copy it
 * into the client bundle. The only active value is "1". No value turns the
 * Vercel or Lambda/ECS signals off, so it is not a bypass.
 *
 * Lightsail is the intended host for the private Agents API, worker, and
 * PostgreSQL. This repository does not provision or verify that host. Do not
 * set PAIRFI_PUBLIC_WEB_RUNTIME on the Agents API, the worker, or the database
 * host. Those processes are not a public web runtime unless they also match
 * one of the signals above. The Agents service opens only an explicit
 * AGENTS_DATABASE_URL and fails closed when that URL is absent.
 */
export const PUBLIC_WEB_RUNTIME_ENV = "PAIRFI_PUBLIC_WEB_RUNTIME";

const AWS_PUBLIC_RUNTIME_SIGNALS = [
  "AWS_EXECUTION_ENV",
  "AWS_LAMBDA_FUNCTION_NAME",
  "LAMBDA_TASK_ROOT",
  "ECS_CONTAINER_METADATA_URI",
  "ECS_CONTAINER_METADATA_URI_V4",
  "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
] as const;

function present(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** True only for a hosted public web/API runtime. */
export function hostedPublicWebRuntime(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL === "1") return true;
  if (env[PUBLIC_WEB_RUNTIME_ENV] === "1") return true;
  return AWS_PUBLIC_RUNTIME_SIGNALS.some((key) => present(env[key]));
}

/** Public web/API runtime. Local development and the dedicated Agents service are false. */
export function hostedEnvironment(env: Record<string, string | undefined> = process.env): boolean {
  return hostedPublicWebRuntime(env);
}
