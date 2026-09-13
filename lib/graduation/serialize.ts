import { classifyGraduationKind, normalizeAmmPool, toMarketV4, type GraduationKind, type V4Graduation, type V4GraduationRecord } from "./model";

function exactUint(value: string | bigint | { toString(): string } | null | undefined): string | null {
  if (value == null) return null;
  return value.toString();
}

export type SerializedGraduation = {
  graduationKind: GraduationKind;
  ammPool: string | null;
  v4: V4Graduation | null;
  graduationDustBase: string | null;
  graduationDustQuote: string | null;
};

export function serializeGraduation(input: {
  ammPool?: string | null;
  v4?: V4GraduationRecord | null;
  graduationDustBase?: string | bigint | { toString(): string } | null;
  graduationDustQuote?: string | bigint | { toString(): string } | null;
}): SerializedGraduation {
  const dustBase = exactUint(input.graduationDustBase);
  const dustQuote = exactUint(input.graduationDustQuote);
  const v4 = toMarketV4(
    input.v4
      ? {
          ...input.v4,
          dustBase: input.v4.dustBase ?? input.graduationDustBase,
          dustQuote: input.v4.dustQuote ?? input.graduationDustQuote,
        }
      : null,
  );
  return {
    graduationKind: classifyGraduationKind({ ammPool: input.ammPool, v4: input.v4 }),
    ammPool: normalizeAmmPool(input.ammPool),
    v4,
    graduationDustBase: dustBase,
    graduationDustQuote: dustQuote,
  };
}
