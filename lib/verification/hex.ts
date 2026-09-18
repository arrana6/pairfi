import { getAddress, type Address, type Hex } from "viem";

export function normalizeHex(value: string): Hex {
  const trimmed = value.trim().toLowerCase();
  const withPrefix = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-f]*$/.test(withPrefix) || withPrefix.length % 2 !== 0) {
    throw new Error(`Invalid hex: ${value.slice(0, 18)}…`);
  }
  return withPrefix as Hex;
}

export function strip0x(value: string): string {
  const hex = normalizeHex(value);
  return hex.slice(2);
}

export function hexByteLength(value: string): number {
  return strip0x(value).length / 2;
}

export function readHexBytes(value: string, start: number, length: number): Hex {
  const body = strip0x(value);
  const from = start * 2;
  const to = from + length * 2;
  if (to > body.length) {
    throw new Error(`Hex slice out of range: start=${start} length=${length}`);
  }
  return `0x${body.slice(from, to)}` as Hex;
}

export function writeHexBytes(value: string, start: number, replacement: string): Hex {
  const body = strip0x(value);
  const repl = strip0x(replacement);
  const from = start * 2;
  const to = from + repl.length;
  if (to > body.length) {
    throw new Error(`Hex write out of range: start=${start} bytes=${repl.length / 2}`);
  }
  return `0x${body.slice(0, from)}${repl}${body.slice(to)}` as Hex;
}

export function addressFromWord(word: string): Address {
  const body = strip0x(word).padStart(64, "0");
  return getAddress(`0x${body.slice(-40)}`);
}

export function isEmptyHex(value: string | undefined | null): boolean {
  if (!value) return true;
  const body = value.trim().toLowerCase();
  return body === "" || body === "0x" || body === "0x0";
}
