import { withNativeApi } from "@/lib/native-api";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { audit } from "@/lib/admin/auth";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async (_a, req) => {
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind");
  const proposals = await prisma.multisigProposal.findMany({ where: kind ? { kind } : undefined, orderBy: { createdAt: "desc" }, take: 100 });
  return json({ proposals });
});

const createSchema = z.object({
  kind: z.string().min(2).max(40),
  title: z.string().min(2).max(120),
  description: z.string().max(1000).optional(),
  target: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  calldata: z.string().regex(/^0x([0-9a-fA-F]{2})*$/),
  value: z.string().regex(/^\d+$/).optional(),
  decoded: z.unknown().optional(),
});

/**
 * Proposals are prepared transactions for the multisig/timelock. The server never holds signing keys:
 * it stores the target + calldata, signers load it into their Safe, and the indexer confirms execution.
 */
const localPOST = adminRoute(["SUPER_ADMIN", "TREASURY_MANAGER", "RISK_MANAGER", "ASSET_MANAGER", "OPERATIONS"], async (admin, req) => {
  const body = createSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const p = await prisma.multisigProposal.create({
    data: {
      kind: body.data.kind,
      title: body.data.title,
      description: body.data.description,
      target: body.data.target.toLowerCase(),
      calldata: body.data.calldata,
      value: body.data.value ?? "0",
      decoded: (body.data.decoded as object | undefined) ?? undefined,
      status: "PENDING_SIGNATURES",
      createdBy: admin.wallet.toLowerCase(),
    },
  });
  await audit(admin, "PROPOSAL_CREATED", { target: p.id, newValue: `${p.kind}: ${p.title}` });
  return json({ proposal: p });
});

const updateSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["DRAFT", "PENDING_SIGNATURES", "QUEUED", "EXECUTED", "CANCELLED"]),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  safeTxHash: z.string().max(80).optional(),
});

const localPATCH = adminRoute(["SUPER_ADMIN", "TREASURY_MANAGER", "OPERATIONS"], async (admin, req) => {
  const body = updateSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return error("Invalid request", 400, body.error.flatten());
  const before = await prisma.multisigProposal.findUnique({ where: { id: body.data.id } });
  if (!before) return error("Proposal not found", 404);
  const after = await prisma.multisigProposal.update({ where: { id: body.data.id }, data: { status: body.data.status, txHash: body.data.txHash, safeTxHash: body.data.safeTxHash } });
  await audit(admin, "PROPOSAL_STATUS", { target: after.id, oldValue: before.status, newValue: after.status, txHash: body.data.txHash });
  return json({ proposal: after });
});

export const GET = withNativeApi(localGET);
export const POST = withNativeApi(localPOST);
export const PATCH = withNativeApi(localPATCH);
