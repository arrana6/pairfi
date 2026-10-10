/** Application owner cookie. This is not a chain account. */
export const AGENT_OWNER_COOKIE = "pairfi_agent_owner";

const OWNER_ID = /^own_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAgentOwnerId(value: string): boolean {
  return OWNER_ID.test(value) || /^usr_[a-f0-9]{64}$/.test(value);
}

export function createAgentOwnerId(): string {
  return `own_${crypto.randomUUID()}`;
}
