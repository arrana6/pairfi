import { AdminAuthError, requireAdmin, type AdminIdentity } from "@/lib/admin/auth";
import { error } from "@/lib/api/serialize";
import type { AdminPermission } from "@/lib/admin/roles";

/** Wrap an admin route handler with authentication, role checks and consistent error responses. */
export function adminRoute<Ctx>(roles: AdminPermission[] | undefined, handler: (admin: AdminIdentity, req: Request, ctx: Ctx) => Promise<Response>) {
  return async (req: Request, ctx: Ctx) => {
    try {
      const admin = await requireAdmin(roles, req);
      return await handler(admin, req, ctx);
    } catch (err) {
      if (err instanceof AdminAuthError) return error(err.message, err.status, undefined, err.code);
      console.error("[pairfi-admin] request failed", err instanceof Error ? err.name : "unknown");
      return error("Admin data is unavailable. Please retry.", 503, undefined, "ADMIN_DATA_UNAVAILABLE");
    }
  };
}
