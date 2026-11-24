import type { EvidenceRecord, Finding, TokenRiskObservation } from "./types";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function investigateTokenRisk(observation: TokenRiskObservation | null): { evidence: EvidenceRecord[]; findings: Finding[] } {
  if (!observation || observation.verification === "unavailable" || !ADDRESS.test(observation.token)) {
    return {
      evidence: [],
      findings: [
        {
          id: "token-risk:unavailable",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "token-privilege",
          statement: "Verified token-privilege data is not available for this market.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Bytecode was not scored, and no privilege was guessed."],
        },
      ],
    };
  }
  if (observation.verification === "bytecode-only") {
    return {
      evidence: [],
      findings: [
        {
          id: "token-risk:bytecode",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "token-privilege",
          statement: "Only unverified bytecode is available, so token privileges were not reported.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Bytecode-level guesses are not treated as verified privileges or a security score."],
        },
      ],
    };
  }
  const fields = [
    ["ownerRenounced", observation.ownerRenounced],
    ["mintable", observation.mintable],
    ["pauseable", observation.pauseable],
    ["transferRestricted", observation.transferRestricted],
  ] as const;
  const known = fields.filter((entry): entry is [(typeof fields)[number][0], boolean] => entry[1] !== null);
  if (known.length === 0 || !observation.sourceName) {
    return {
      evidence: [],
      findings: [
        {
          id: "token-risk:incomplete",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "token-privilege",
          statement: "The verified source did not supply a named privilege observation.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Missing privilege fields stay unknown."],
        },
      ],
    };
  }
  const evidence: EvidenceRecord[] = known.map(([name, value]) => ({
    id: `token:${observation.token.toLowerCase()}:${name}`,
    category: "token-metadata",
    market: observation.market,
    observedAtMs: 0,
    source: { chainId: observation.market.chainId, name: observation.sourceName ?? "verified-source" },
    description: "Privilege flag supplied by a named verified-source record.",
    data: { token: observation.token, field: name, value },
  }));
  return {
    evidence,
    findings: known.map(([name, value]) => ({
      id: `token:${observation.token.toLowerCase()}:${name}:finding`,
      status: "VERIFIED" as const,
      classification: "third-party-observation" as const,
      kind: "token-privilege" as const,
      statement: `${observation.sourceName} records ${name} as ${value ? "true" : "false"} for ${observation.token}.`,
      evidenceIds: [`token:${observation.token.toLowerCase()}:${name}`],
      calculations: { [name]: value ? 1 : 0 },
      limitations: ["This repeats a named verified-source flag. It is not an audit opinion or a safety guarantee."],
    })),
  };
}
