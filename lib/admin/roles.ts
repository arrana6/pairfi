/** Portal permissions are derived only from ProtocolAccessManager, never AdminUser.roles. */
export const ADMIN_CHAIN_ID = 46630;
export const ON_CHAIN_ROLES = [
  "DEFAULT_ADMIN_ROLE", "ASSET_MANAGER_ROLE", "RISK_MANAGER_ROLE", "FEE_MANAGER_ROLE",
  "TREASURY_MANAGER_ROLE", "EMERGENCY_ROLE", "OPERATIONS_ROLE",
] as const;
export type OnChainRole = (typeof ON_CHAIN_ROLES)[number];
export type OnChainRoles = Record<OnChainRole, boolean>;

const PERMISSIONS = {
  SUPER_ADMIN: "DEFAULT_ADMIN_ROLE",
  ASSET_MANAGER: "ASSET_MANAGER_ROLE",
  RISK_MANAGER: "RISK_MANAGER_ROLE",
  FEE_MANAGER: "FEE_MANAGER_ROLE",
  TREASURY_MANAGER: "TREASURY_MANAGER_ROLE",
  EMERGENCY: "EMERGENCY_ROLE",
  OPERATIONS: "OPERATIONS_ROLE",
} as const;
export type AdminPermission = keyof typeof PERMISSIONS;

export function permissionsFromChain(roles: OnChainRoles): AdminPermission[] {
  return (Object.keys(PERMISSIONS) as AdminPermission[]).filter((p) => roles[PERMISSIONS[p]] === true);
}

export function hasAdminPermission(roles: OnChainRoles, required?: readonly AdminPermission[]): boolean {
  const held = permissionsFromChain(roles);
  if (!held.length) return false;
  return !required?.length || held.includes("SUPER_ADMIN") || required.some((p) => held.includes(p));
}

export function assertAdminChain(chainId: number): void {
  if (chainId !== ADMIN_CHAIN_ID) throw new Error(`Admin authorization requires chain ${ADMIN_CHAIN_ID}.`);
}
