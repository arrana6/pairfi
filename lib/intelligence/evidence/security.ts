export const intelligenceCapabilities = {
  executionAllowed: false,
  transactionSigning: false,
  contractDeployment: false,
  autonomousTrading: false,
  privateKeyAccess: false,
  productionMutation: false,
  researchOnly: true,
} as const;

const FORBIDDEN = new Set(["sendtransaction", "signtypeddata", "privatekey", "broadcasttransaction"]);

export function assertResearchSurface(value: object): void {
  for (const key of Object.keys(value)) {
    if (FORBIDDEN.has(key.toLowerCase())) throw new Error("Research surface contains a forbidden capability");
  }
  if ("executionAllowed" in value && value.executionAllowed !== false) {
    throw new Error("Research surface allows execution");
  }
}
