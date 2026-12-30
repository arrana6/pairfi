/**
 * Failed and reverted transaction handling. Reuses the existing human-readable
 * error mapper and never retries a rejected wallet request as a new send.
 */
import { humanizeError } from "@/lib/errors";
import type { ExecutionFailure, ExecutionStage } from "./types";

export function handleExecutionFailure(error: unknown, stage: ExecutionStage): ExecutionFailure {
  const message = humanizeError(error);
  return {
    stage,
    reverted: /reverted/i.test(message),
    rejected: /rejected in wallet/i.test(message),
    message,
  };
}

export function receiptFailure(status: "success" | "reverted" | string): ExecutionFailure | null {
  if (status === "success") return null;
  return {
    stage: "receipt",
    reverted: true,
    rejected: false,
    message: "The transaction reverted. Check the explorer receipt.",
  };
}
