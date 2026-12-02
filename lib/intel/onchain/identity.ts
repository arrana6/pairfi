import { getAddress } from "viem";
import { AVAILABILITY, SOURCE_TYPE } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import type { DyorBundle, TokenIdentity } from "../types";

export function buildTokenIdentity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  verification?: { status: "verified" | "unverified" | "not_available"; url?: string | null },
): TokenIdentity {
  const asset = bundle.asset;
  const pairFi = bundle.pairFiToken;
  if (!asset && !pairFi) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "Token identity is not present in the DEXOMO index.",
      chainId: bundle.chainId,
      address: bundle.tokenAddress,
      checksumAddress: safeChecksum(bundle.tokenAddress),
      name: null,
      symbol: null,
      decimals: null,
      totalSupply: null,
      createdBlock: null,
      createdAt: null,
      createdTxHash: null,
      contractVerification: { status: "not_available", evidenceIds: [] },
      pairFiCreator: null,
      evidenceIds: [],
      claims: [],
    };
  }

  const address = (asset?.normalizedAddress ?? pairFi?.address ?? bundle.tokenAddress).toLowerCase();
  const checksum = safeChecksum(address);
  const name = asset?.name ?? pairFi?.name ?? null;
  const symbol = asset?.symbol ?? pairFi?.symbol ?? null;
  const decimals = asset?.decimals ?? null;
  const totalSupply = asset?.totalSupply ?? pairFi?.totalSupply ?? null;
  const createdBlock = pairFi?.blockNumber ?? asset?.firstSeenBlock ?? null;
  const createdAt = pairFi?.createdAt ?? asset?.firstSeenAt ?? null;
  const createdTxHash = pairFi?.txHash ?? null;
  const pairFiCreator = pairFi?.creator ?? null;

  const ev = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: address,
    blockNumber: createdBlock ?? undefined,
    timestamp: createdAt ?? undefined,
    txHash: createdTxHash ?? undefined,
    title: "Token identity from DEXOMO index",
    rawFact: `Indexed token ${checksum}${name ? ` name=${name}` : ""}${symbol ? ` symbol=${symbol}` : ""}${decimals != null ? ` decimals=${decimals}` : ""}${totalSupply ? ` totalSupply=${totalSupply}` : ""}.`,
    structuredFact: {
      address,
      name,
      symbol,
      decimals,
      totalSupply,
      createdBlock,
      createdAt,
      createdTxHash,
      source: asset?.source ?? "pairfi_token",
      metadataStatus: asset?.metadataStatus ?? null,
    },
  });

  const claims = [
    linkClaim(`Contract address is ${checksum}.`, [ev.id]),
  ];
  if (name) claims.push(linkClaim(`Indexed name is ${name}.`, [ev.id]));
  if (symbol) claims.push(linkClaim(`Indexed symbol is ${symbol}.`, [ev.id]));
  if (decimals != null) claims.push(linkClaim(`Indexed decimals are ${decimals}.`, [ev.id]));
  if (totalSupply) claims.push(linkClaim(`Indexed total supply is ${totalSupply}.`, [ev.id]));
  if (createdBlock) claims.push(linkClaim(`Indexed creation/first-seen block is ${createdBlock}.`, [ev.id]));

  const verifyIds: string[] = [];
  let verifyStatus: TokenIdentity["contractVerification"]["status"] = "not_available";
  if (verification && verification.status !== "not_available") {
    verifyStatus = verification.status;
    const ve = evidence.indexFact({
      sourceType: SOURCE_TYPE.BLOCKSCOUT,
      chainId: bundle.chainId,
      tokenAddress: address,
      url: verification.url ?? null,
      title: "Blockscout contract verification",
      rawFact:
        verification.status === "verified"
          ? "Blockscout reports this contract as verified."
          : "Blockscout reports this contract as not verified.",
      structuredFact: { status: verification.status },
    });
    verifyIds.push(ve.id);
    claims.push(
      linkClaim(
        verification.status === "verified"
          ? "Blockscout reports the contract source as verified."
          : "Blockscout reports the contract source as unverified.",
        [ve.id],
      ),
    );
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    chainId: bundle.chainId,
    address,
    checksumAddress: checksum,
    name,
    symbol,
    decimals,
    totalSupply,
    createdBlock,
    createdAt,
    createdTxHash,
    contractVerification: { status: verifyStatus, evidenceIds: verifyIds },
    pairFiCreator,
    evidenceIds: [ev.id, ...verifyIds],
    claims,
  };
}

function safeChecksum(address: string): string {
  try {
    return getAddress(address);
  } catch {
    return address.toLowerCase();
  }
}
