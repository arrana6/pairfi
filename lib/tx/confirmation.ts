/**
 * Transaction confirmation model. The chain receipt for (chainId, account, hash) is the only source of
 * CONFIRMED / REVERTED. Indexing and analytics are separate and can never downgrade a confirmed receipt.
 * This module never signs, submits or opens a network connection; callers supply receipt lookups.
 */

export type ChainStatus = "pending" | "confirmed" | "reverted" | "replaced" | "unknown";
export type IndexingStatus = "pending" | "indexed" | "delayed";

export const INDEXING_DELAY_MESSAGE = "Transaction confirmed. DEXOMO is still indexing the result.";
export const UNKNOWN_CONFIRMATION_MESSAGE = "Confirmation status is unknown right now. Do not submit again; check the explorer or recheck shortly.";
export const TX_RECORD_PREFIX = "pairfi:tx:";

export type RawReceipt = {
  status?: unknown;
  transactionHash?: string;
  from?: string;
  blockNumber?: bigint | number | string | null;
};

export type ReplacementInfo = {
  reason: "cancelled" | "replaced" | "repriced" | string;
  transaction?: { hash?: string } | null;
  transactionReceipt?: { transactionHash?: string; status?: string } | null;
};

export type TxRecord = {
  version: 2;
  key: string;
  chainId: number;
  account: string;
  hash: string;
  label: string;
  stepIndex: number;
  chainStatus: ChainStatus;
  indexing: IndexingStatus;
  updatedAt: string;
  /** Set on an original whose nonce was taken by `replacedBy` (repriced or replaced). */
  replacedBy?: string;
  /** Set on a replacement transaction: the original hash it replaced. */
  replaces?: string;
};

export type TxRecordStore = {
  save(record: TxRecord): void;
  byHash(chainId: number, account: string, hash: string): TxRecord | null;
  /** Hash of a submission with this key whose outcome is still open (pending or unknown), or null. */
  openFor(key: string): string | null;
  list(chainId: number, account: string): TxRecord[];
};

const lc = (v: string) => v.toLowerCase();
const recordId = (chainId: number, account: string, hash: string) => `${chainId}:${lc(account)}:${lc(hash)}`;

/** Identity of one intended write: chain, account and the exact step targets, methods, args and values. */
export function submissionKey(chainId: number, account: string, steps: { label: string; address: string; functionName: unknown; args?: unknown; value?: bigint }[]): string {
  const body = steps.map((s) => [lc(s.address), String(s.functionName), s.args ?? null, s.value ?? null]);
  return `${chainId}:${lc(account)}:${JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? `${v}n` : v))}`;
}

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const isTxHash = (v: unknown): v is `0x${string}` => typeof v === "string" && TX_HASH.test(v);
export const isAddressLike = (v: unknown): v is `0x${string}` => typeof v === "string" && ADDRESS.test(v);

export type ReceiptVerdict = "confirmed" | "reverted" | "mismatch" | "incomplete";

/**
 * Definitive attribution needs a well-formed transactionHash equal to the expected hash AND a well-formed `from`
 * equal to the expected account (case-insensitive). No independently verified substitute exists in this codebase,
 * so missing or malformed fields are "incomplete" (=> UNKNOWN), never confirmed.
 * Status: viem's formatted receipts use exactly "success" | "reverted" (formatted from RPC 0x1 / 0x0). Raw RPC
 * values ("0x1"/"0x0"), numbers, booleans, missing or any other status are deliberately NOT interpreted => "incomplete".
 */
export function classifyReceipt(receipt: RawReceipt | null | undefined, hash: string, account: string): ReceiptVerdict {
  if (!receipt || !isTxHash(receipt.transactionHash) || !isAddressLike(receipt.from)) return "incomplete";
  if (lc(receipt.transactionHash) !== lc(hash) || lc(receipt.from) !== lc(account)) return "mismatch";
  if (receipt.status === "success") return "confirmed";
  if (receipt.status === "reverted") return "reverted";
  return "incomplete";
}

function validRecord(r: unknown): r is TxRecord {
  const x = r as TxRecord;
  return !!x && x.version === 2 && typeof x.hash === "string" && typeof x.account === "string" && typeof x.chainId === "number" && typeof x.key === "string";
}

/** Identity of a changed record. Listeners must still scope by chainId + account before using it. */
export type TxRecordChange = { chainId: number; account: string; hash: string };
const recordListeners = new Set<(change: TxRecordChange) => void>();

function emitRecordChange(change: TxRecordChange) {
  for (const listener of [...recordListeners]) {
    try {
      listener(change);
    } catch {
      /* a listener failure never affects the write */
    }
  }
}

/** Parse a storage key written by browserTxRecordStore back into its identity, or null for foreign keys. */
export function parseTxRecordKey(key: string | null | undefined): TxRecordChange | null {
  if (!key || !key.startsWith(TX_RECORD_PREFIX)) return null;
  const [chain, account, hash] = key.slice(TX_RECORD_PREFIX.length).split(":");
  const chainId = Number(chain);
  if (!Number.isInteger(chainId) || !account || !hash) return null;
  return { chainId, account: lc(account), hash: lc(hash) };
}

/**
 * Subscribe to record writes: same-document saves (any store) and, in a browser, `storage` events from other tabs
 * for this store's keys. Returns an unsubscribe function. Never reads or exposes anything but record identity.
 */
export function subscribeTxRecords(listener: (change: TxRecordChange) => void): () => void {
  recordListeners.add(listener);
  const win = typeof window === "undefined" ? null : window;
  const onStorage = (event: StorageEvent) => {
    const change = parseTxRecordKey(event.key);
    if (change) listener(change);
  };
  win?.addEventListener("storage", onStorage);
  return () => {
    recordListeners.delete(listener);
    win?.removeEventListener("storage", onStorage);
  };
}

export function memoryTxRecordStore(): TxRecordStore & { all(): TxRecord[] } {
  const rows = new Map<string, TxRecord>();
  return {
    save(record) {
      rows.set(recordId(record.chainId, record.account, record.hash), { ...record, account: lc(record.account), hash: lc(record.hash) });
      emitRecordChange({ chainId: record.chainId, account: lc(record.account), hash: lc(record.hash) });
    },
    byHash(chainId, account, hash) {
      return rows.get(recordId(chainId, account, hash)) ?? null;
    },
    openFor(key) {
      const open = [...rows.values()].find((r) => r.key === key && (r.chainStatus === "pending" || r.chainStatus === "unknown"));
      return open?.hash ?? null;
    },
    list(chainId, account) {
      return [...rows.values()].filter((r) => r.chainId === chainId && r.account === lc(account)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    all: () => [...rows.values()],
  };
}

/**
 * Session-scoped store (survives refresh, not other tabs/devices). Records are a hint, not evidence: only a receipt
 * verified in this session (see markVerified) makes a record show as confirmed. Any storage failure (missing,
 * throwing getter, quota, throwing methods) degrades to "no persistence" and never throws to callers.
 */
export function browserTxRecordStore(): TxRecordStore | null {
  let bin: Storage | null = null;
  try {
    bin = typeof sessionStorage === "undefined" ? null : sessionStorage;
    if (bin) void bin.length;
  } catch {
    bin = null;
  }
  if (!bin) return null;
  const storage = bin;
  const read = (): TxRecord[] => {
    const out: TxRecord[] = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(TX_RECORD_PREFIX)) continue;
        try {
          const v = JSON.parse(storage.getItem(k) ?? "null");
          if (validRecord(v)) out.push(v);
        } catch {
          /* ignore corrupt rows */
        }
      }
    } catch {
      /* storage became unavailable */
    }
    return out;
  };
  return {
    save(record) {
      try {
        storage.setItem(TX_RECORD_PREFIX + recordId(record.chainId, record.account, record.hash), JSON.stringify({ ...record, account: lc(record.account), hash: lc(record.hash) }));
      } catch {
        /* quota or disabled storage: in-memory guards still apply */
        return;
      }
      emitRecordChange({ chainId: record.chainId, account: lc(record.account), hash: lc(record.hash) });
    },
    byHash(chainId, account, hash) {
      try {
        const v = JSON.parse(storage.getItem(TX_RECORD_PREFIX + recordId(chainId, account, hash)) ?? "null");
        return validRecord(v) ? v : null;
      } catch {
        return null;
      }
    },
    openFor(key) {
      return read().find((r) => r.key === key && (r.chainStatus === "pending" || r.chainStatus === "unknown"))?.hash ?? null;
    },
    list(chainId, account) {
      return read().filter((r) => r.chainId === chainId && r.account === lc(account)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
  };
}

/** Receipts verified in this JS session, keyed chainId:account:hash. Storage alone never populates this. */
const sessionVerified = new Map<string, "confirmed" | "reverted">();
export function markVerified(chainId: number, account: string, hash: string, status: "confirmed" | "reverted") {
  sessionVerified.set(recordId(chainId, account, hash), status);
}
export function sessionVerification(chainId: number, account: string, hash: string): "confirmed" | "reverted" | null {
  return sessionVerified.get(recordId(chainId, account, hash)) ?? null;
}
export function resetSessionVerificationForTests() {
  sessionVerified.clear();
}

export type ReconcileResult =
  | { status: "confirmed" | "reverted" | "pending" | "unknown" | "replaced"; record: TxRecord }
  | { status: "not_attributable"; reason: string };

/**
 * Re-derive a stored transaction's status from its receipt (e.g. after refresh or a wallet switch).
 * Wrong-chain or wrong-account context never yields success; an RPC failure is "unknown", not "reverted".
 * A stored confirmed/reverted record is re-verified from its receipt once per session before being trusted.
 */
export async function reconcileStoredTransaction(
  record: TxRecord,
  context: { chainId: number; account: string | null | undefined },
  getReceipt: (hash: string) => Promise<RawReceipt | null>,
  opts: { store?: TxRecordStore | null; now?: () => Date } = {},
): Promise<ReconcileResult> {
  if (record.chainId !== context.chainId) return { status: "not_attributable", reason: `Transaction belongs to chain ${record.chainId}.` };
  if (!context.account || lc(context.account) !== lc(record.account)) return { status: "not_attributable", reason: "Transaction belongs to a different account." };
  if (record.chainStatus === "replaced") return { status: "replaced", record };
  const stamp = () => (opts.now ?? (() => new Date()))().toISOString();
  const save = (next: TxRecord) => {
    try {
      opts.store?.save(next);
    } catch {
      /* best effort */
    }
  };
  const terminal = record.chainStatus === "confirmed" || record.chainStatus === "reverted";
  const known = sessionVerification(record.chainId, record.account, record.hash);
  if (terminal && known === record.chainStatus) return { status: known, record };
  let receipt: RawReceipt | null;
  try {
    receipt = await getReceipt(record.hash);
  } catch {
    if (terminal) return { status: "unknown", record }; // do not overwrite a stored outcome on an RPC failure
    const next = { ...record, chainStatus: "unknown" as const, updatedAt: stamp() };
    save(next);
    return { status: "unknown", record: next };
  }
  if (!receipt) return { status: terminal ? "unknown" : "pending", record };
  const verdict = classifyReceipt(receipt, record.hash, record.account);
  if (verdict === "mismatch") return { status: "not_attributable", reason: "Receipt does not match this transaction or account." };
  if (verdict === "incomplete") {
    if (terminal) return { status: "unknown", record };
    const next = { ...record, chainStatus: "unknown" as const, updatedAt: stamp() };
    save(next);
    return { status: "unknown", record: next };
  }
  markVerified(record.chainId, record.account, record.hash, verdict);
  const next: TxRecord = { ...record, chainStatus: verdict, updatedAt: stamp() };
  save(next);
  return { status: verdict, record: next };
}
