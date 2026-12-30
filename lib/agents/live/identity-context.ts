import { AsyncLocalStorage } from "node:async_hooks";
/** Set only by verified Next sessions or the authenticated service-to-service proxy. */
export const agentRequestIdentity = new AsyncLocalStorage<string | null>();
