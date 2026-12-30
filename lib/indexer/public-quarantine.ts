import { Prisma } from "@/lib/generated/prisma/client";

/** Public readers withhold markets when quarantine evidence cannot be queried. */
export const QUARANTINE_PUBLIC_UNAVAILABLE =
  "Quarantine evidence is unavailable. Public markets are withheld.";

export class QuarantineUnavailableError extends Error {
  constructor(message = QUARANTINE_PUBLIC_UNAVAILABLE) {
    super(message);
    this.name = "QuarantineUnavailableError";
  }
}

/** Active quarantine hides the market. A released row is public again. */
export function quarantineHidesMarket(
  pair: { releasedAt: Date | null } | null | undefined,
  token: { releasedAt: Date | null } | null | undefined,
): boolean {
  return (pair != null && pair.releasedAt == null) || (token != null && token.releasedAt == null);
}

/** One query predicate. Released rows stay visible. Missing tables surface as a query error. */
export function activeQuarantineExclusion(): Prisma.PairWhereInput {
  return {
    AND: [
      { OR: [{ quarantine: { is: null } }, { quarantine: { is: { releasedAt: { not: null } } } }] },
      {
        OR: [
          { base: { quarantine: { is: null } } },
          { base: { quarantine: { is: { releasedAt: { not: null } } } } },
        ],
      },
    ],
  };
}

export function publicNativePairWhere(extra: Prisma.PairWhereInput = {}): Prisma.PairWhereInput {
  return { AND: [extra, activeQuarantineExclusion()] };
}

export function activeTokenQuarantineExclusion(): Prisma.TokenWhereInput {
  return { OR: [{ quarantine: { is: null } }, { quarantine: { is: { releasedAt: { not: null } } } }] };
}

/**
 * SQL form of activeQuarantineExclusion for statements that already alias Pair as p.
 * Counts and pages that use this fragment do not include hidden rows.
 */
export function nativeQuarantineSql(): Prisma.Sql {
  return Prisma.sql`
    AND NOT EXISTS (
      SELECT 1 FROM "PairQuarantine" q
      WHERE q."pairId" = p."pairId" AND q."releasedAt" IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM "TokenQuarantine" tq
      WHERE tq."tokenAddress" = p."baseToken" AND tq."releasedAt" IS NULL
    )`;
}

export function isQuarantineStorageError(err: unknown): boolean {
  return mentionsMissingTable(err, /PairQuarantine|TokenQuarantine/);
}

export function mentionsMissingTable(err: unknown, table: RegExp): boolean {
  const blob = errorBlob(err);
  if (!table.test(blob)) return false;
  return /P2021|42P01|does not exist/i.test(blob);
}

function errorBlob(err: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown, depth: number) => {
    if (value == null || depth > 5 || seen.has(value)) return;
    if (typeof value === "string") {
      parts.push(value);
      return;
    }
    if (typeof value !== "object") return;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (typeof record.code === "string") parts.push(record.code);
    if (typeof record.message === "string") parts.push(record.message);
    if (record.meta != null) parts.push(JSON.stringify(record.meta));
    if ("cause" in record) walk(record.cause, depth + 1);
  };
  walk(err, 0);
  return parts.join("\n");
}
