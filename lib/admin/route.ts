import { AdminAuthError, requireAdmin, type AdminIdentity } from "@/lib/admin/auth";
import { error } from "@/lib/api/serialize";
import type { AdminRole } from "@/lib/generated/prisma/enums";

/** Wrap an admin route handler with authentication, role checks and consistent error responses. */
export function adminRoute<Ctx>(roles: AdminRole[] | undefined, handler: (admin: AdminIdentity, req: Request, ctx: Ctx) => Promise<Response>) {
  return async (req: Request, ctx: Ctx) => {
    try {
      const admin = await requireAdmin(roles, req);
      return await handler(admin, req, ctx);
    } catch (err) {
      if (err instanceof AdminAuthError) return error(err.message, err.status);
      console.error(err);
      return error((err as Error).message ?? "Internal error", 500);
    }
  };
}
