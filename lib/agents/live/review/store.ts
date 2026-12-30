import type {
  AuditEvent,
  ExecutionAttempt,
  IdempotencyRecord,
  OutboxItem,
  ProposalRevision,
  ProposalRoot,
  ValidationRecord,
} from "@/lib/agents/live/review/types";
import { ReviewError } from "@/lib/agents/live/review/types";

export type SecurityLogEntry = { at: string; actor: string | null; action: string; target: string; outcome: string };

/** One atomic unit of work. Every mutation of one decision happens inside a single transaction. */
export interface ReviewTx {
  getRoot(proposalId: string): ProposalRoot | null;
  putRoot(root: ProposalRoot): void;
  getRevision(proposalId: string, revision: number): ProposalRevision | null;
  listRevisions(proposalId: string): ProposalRevision[];
  allRevisions(): ProposalRevision[];
  putRevision(revision: ProposalRevision): void;
  addValidation(validation: ValidationRecord): void;
  getValidation(id: string): ValidationRecord | null;
  listValidations(proposalId: string, revision: number): ValidationRecord[];
  appendEvent(event: Omit<AuditEvent, "sequence">): AuditEvent;
  listEvents(proposalId: string): AuditEvent[];
  /** Unique (eventId, recipientId, channel). A duplicate returns the existing row. */
  putOutbox(item: OutboxItem): OutboxItem;
  updateOutbox(item: OutboxItem): void;
  listOutbox(): OutboxItem[];
  getIdempotency(key: string): IdempotencyRecord | null;
  putIdempotency(record: IdempotencyRecord): void;
  putAttempt(attempt: ExecutionAttempt): void;
  getAttempt(id: string): ExecutionAttempt | null;
  listAttempts(proposalId: string): ExecutionAttempt[];
  /** Projection of the decision onto the related AgentSuggestion row. */
  projectSuggestion(suggestionId: string, status: string): void;
  suggestionProjection(suggestionId: string): string | null;
  /** Fault-injection point used by deterministic acceptance fixtures. */
  checkpoint(name: string): void;
}

export interface ReviewStore {
  transaction<T>(fn: (tx: ReviewTx) => Promise<T> | T): Promise<T>;
  read<T>(fn: (tx: ReviewTx) => Promise<T> | T): Promise<T>;
  /** Restricted security log. Never part of a proposal timeline. */
  logSecurity(entry: SecurityLogEntry): Promise<void>;
}

type State = {
  roots: Record<string, ProposalRoot>;
  revisions: Record<string, ProposalRevision>;
  validations: Record<string, ValidationRecord>;
  events: AuditEvent[];
  outbox: Record<string, OutboxItem>;
  idempotency: Record<string, IdempotencyRecord>;
  attempts: Record<string, ExecutionAttempt>;
  suggestions: Record<string, string>;
};

function emptyState(): State {
  return { roots: {}, revisions: {}, validations: {}, events: [], outbox: {}, idempotency: {}, attempts: {}, suggestions: {} };
}

const key = (proposalId: string, revision: number) => `${proposalId}#${revision}`;
const clone = <T>(value: T): T => structuredClone(value);

export type MemoryReviewStore = ReviewStore & {
  failAt: Set<string>;
  unavailable: boolean;
  security: SecurityLogEntry[];
  snapshot(): State;
};

/**
 * Serialized, copy-on-write store: a transaction commits all of its writes or none.
 * Used by local deterministic fixtures. Production storage must provide the same contract.
 */
export function createMemoryReviewStore(): MemoryReviewStore {
  let state = emptyState();
  let queue: Promise<unknown> = Promise.resolve();
  const failAt = new Set<string>();
  const security: SecurityLogEntry[] = [];

  function view(target: State, writable: boolean): ReviewTx {
    const guard = () => {
      if (!writable) throw new Error("Read-only review view cannot mutate storage.");
    };
    return {
      getRoot: (id) => (target.roots[id] ? clone(target.roots[id]) : null),
      putRoot: (root) => { guard(); target.roots[root.proposalId] = clone(root); },
      getRevision: (id, rev) => (target.revisions[key(id, rev)] ? clone(target.revisions[key(id, rev)]) : null),
      listRevisions: (id) => Object.values(target.revisions).filter((r) => r.proposalId === id).sort((a, b) => a.revision - b.revision).map(clone),
      allRevisions: () => Object.values(target.revisions).map(clone),
      putRevision: (rev) => { guard(); target.revisions[key(rev.proposalId, rev.revision)] = clone(rev); },
      addValidation: (v) => {
        guard();
        if (target.validations[v.id]) throw new ReviewError("Validation already recorded.", 409, "VALIDATION_EXISTS");
        target.validations[v.id] = clone(v);
      },
      getValidation: (id) => (target.validations[id] ? clone(target.validations[id]) : null),
      listValidations: (id, rev) => Object.values(target.validations).filter((v) => v.proposalId === id && v.revision === rev).sort((a, b) => a.checkedAt.localeCompare(b.checkedAt) || a.id.localeCompare(b.id)).map(clone),
      appendEvent: (event) => {
        guard();
        if (target.events.some((e) => e.id === event.id)) throw new ReviewError("Event already recorded.", 409, "EVENT_EXISTS");
        const sequence = target.events.filter((e) => e.proposalId === event.proposalId).length + 1;
        const full = { ...clone(event), sequence };
        target.events.push(full);
        return clone(full);
      },
      listEvents: (id) => target.events.filter((e) => e.proposalId === id).map(clone),
      putOutbox: (item) => {
        guard();
        const existing = Object.values(target.outbox).find((o) => o.eventId === item.eventId && o.recipientId === item.recipientId && o.channel === item.channel);
        if (existing) return clone(existing);
        target.outbox[item.id] = clone(item);
        return clone(item);
      },
      updateOutbox: (item) => { guard(); target.outbox[item.id] = clone(item); },
      listOutbox: () => Object.values(target.outbox).map(clone),
      getIdempotency: (k) => (target.idempotency[k] ? clone(target.idempotency[k]) : null),
      putIdempotency: (r) => { guard(); target.idempotency[r.key] = clone(r); },
      putAttempt: (a) => { guard(); target.attempts[a.id] = clone(a); },
      getAttempt: (id) => (target.attempts[id] ? clone(target.attempts[id]) : null),
      listAttempts: (id) => Object.values(target.attempts).filter((a) => a.proposalId === id).map(clone),
      projectSuggestion: (id, status) => { guard(); target.suggestions[id] = status; },
      suggestionProjection: (id) => target.suggestions[id] ?? null,
      checkpoint: (name) => {
        if (failAt.has(name)) throw new Error(`Injected storage failure at ${name}.`);
      },
    };
  }

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  }

  const store: MemoryReviewStore = {
    failAt,
    unavailable: false,
    security,
    snapshot: () => clone(state),
    transaction(fn) {
      return serialize(async () => {
        if (store.unavailable) throw new ReviewError("Review storage is unavailable.", 503, "REVIEW_STORAGE_UNAVAILABLE");
        const draft = clone(state);
        const result = await fn(view(draft, true));
        state = draft;
        return result;
      });
    },
    read(fn) {
      return serialize(async () => {
        if (store.unavailable) throw new ReviewError("Review storage is unavailable.", 503, "REVIEW_STORAGE_UNAVAILABLE");
        return fn(view(clone(state), false));
      });
    },
    async logSecurity(entry) {
      security.push(clone(entry));
    },
  };
  return store;
}

let testStore: ReviewStore | null = null;

export function setReviewStoreForTests(store: ReviewStore | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Review store test override is refused in production.");
  testStore = store;
}

/**
 * Durable review storage requires the review-ledger migration. Until it is provisioned,
 * every queue, detail and decision path reports unavailable instead of an empty queue.
 */
export function getReviewStore(): ReviewStore {
  if (testStore) return testStore;
  throw new ReviewError("Agents review storage is not provisioned.", 503, "REVIEW_STORAGE_UNPROVISIONED");
}
