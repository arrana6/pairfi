import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { TradingError } from "../../domain/errors.ts";

function digest(message: string): Uint8Array {
  const body = new TextEncoder().encode(message);
  const prefix = new TextEncoder().encode(`\u0019Ethereum Signed Message:\n${body.length}`);
  const combined = new Uint8Array(prefix.length + body.length);
  combined.set(prefix, 0);
  combined.set(body, prefix.length);
  return keccak_256(combined);
}

function privateKeyBytes(privateKeyHex: string): Uint8Array {
  const hex = privateKeyHex.startsWith("0x") ? privateKeyHex.slice(2) : privateKeyHex;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new TradingError("SIGNER_KEY_INVALID", "Paper signer key must be 32 bytes hex");
  return hexToBytes(hex);
}

/** EIP-191 personal_sign. Returns a 65-byte 0x hex signature with Ethereum v (27/28). */
export function personalSign(message: string, privateKeyHex: string): string {
  const hash = digest(message);
  const signed = secp256k1.sign(hash, privateKeyBytes(privateKeyHex), {
    prehash: false,
    lowS: true,
    format: "recovered",
  });
  const noble = signed instanceof Uint8Array ? signed : new Uint8Array(signed);
  if (noble.length !== 65) throw new Error("Recovered signature was not 65 bytes");
  const eth = new Uint8Array(65);
  eth.set(noble.subarray(1), 0);
  eth[64] = noble[0] + 27;
  return `0x${bytesToHex(eth)}`;
}

export function recoverAddress(message: string, signatureHex: string): string {
  const hex = signatureHex.startsWith("0x") ? signatureHex.slice(2) : signatureHex;
  if (!/^[0-9a-fA-F]{130}$/.test(hex)) {
    throw new TradingError("SIGNATURE_INVALID", "Signature must be 65-byte hex");
  }
  const eth = hexToBytes(hex);
  const noble = new Uint8Array(65);
  const recovery = eth[64] >= 27 ? eth[64] - 27 : eth[64];
  noble[0] = recovery;
  noble.set(eth.subarray(0, 64), 1);
  const hash = digest(message);
  const point = secp256k1.Signature.fromBytes(noble, "recovered").recoverPublicKey(hash);
  const uncompressed = point.toBytes(false);
  const hashed = keccak_256(uncompressed.subarray(1));
  return `0x${bytesToHex(hashed.subarray(12))}`;
}

export function addressFromPrivateKey(privateKeyHex: string): string {
  const pub = secp256k1.getPublicKey(privateKeyBytes(privateKeyHex), false);
  const hashed = keccak_256(pub.subarray(1));
  return `0x${bytesToHex(hashed.subarray(12))}`;
}

export function assertRecoveredSigner(message: string, signature: string, expectedWallet: string): void {
  let recovered: string;
  try {
    recovered = recoverAddress(message, signature);
  } catch (error) {
    if (error instanceof TradingError) throw error;
    throw new TradingError("SIGNATURE_INVALID", "Signature could not be recovered");
  }
  if (recovered !== expectedWallet.toLowerCase()) {
    throw new TradingError("SIGNATURE_MISMATCH", "Recovered signer does not match the wallet");
  }
}
