import { AsyncLocalStorage } from "node:async_hooks";
import { parseCookieHeader } from "@/lib/admin/session-cookie";
export const requestContext = new AsyncLocalStorage<Request>();
export async function headers() {
  const req = requestContext.getStore();
  if (!req) throw new Error("Missing native request context");
  return req.headers;
}
export async function cookies() {
  const values = parseCookieHeader((await headers()).get("cookie"));
  return { get: (name: string) => values[name] ? { name, value: values[name] } : undefined };
}
